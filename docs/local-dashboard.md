# Panel local

## Diseño y ejecución

Interfaz en español servida únicamente en 127.0.0.1. Node sirve la página y conecta directamente con el coordinador y el MCP Playwright local existentes. No hay servicios de Cloudflare ni recursos web externos en la interfaz.

1. Cargar enlaces pegándolos o importando TXT/JSON. Las funciones se descubren por juego: una prueba normal, Ante si existe y todas las compras o variantes encontradas. El usuario no indica cantidades. Elige velocidad, concurrencia, pausa y motor. Pi / GPT-6 Luna / low son los valores iniciales.
2. Iniciar el recorrido automático o preparar unas pocas sesiones para control manual. Cada juego conserva su BrowserContext.
3. Mostrar progreso, capturas, controles, llamadas al modelo y tokens medidos. El refresco de la interfaz no llama al modelo.
4. Consultar las capturas anteriores, el índice de endpoints, los payloads por acción y descargar evidencia. Las capturas históricas no se consideran sesiones vivas.
5. Detener el lote o una sesión. Renovar solamente sesiones manuales vivas cuando el motor lo permita, sin repetir operaciones inciertas.

## Archivos

- `dashboard/server.mjs`: servidor HTTP, coordinación, archivos de evidencia y protección de acceso local.
- `dashboard/public/`: interfaz, estilos y peticiones al servidor.
- `work/dashboard/`: SQLite, llamadas al modelo, logs y evidencia de este panel.

## Uso

Ejecutar `npm run ui` y abrir http://127.0.0.1:8788. `FUZZER_UI_PORT` cambia el puerto y `FUZZER_UI_ROOT` el directorio de datos. Pi usa `PI_CODING_AGENT_DIR`; si no está definido, el panel detecta la carpeta `AppData/Local/Temp/pi-codex` usada durante la configuración o la habitual `.pi/agent`.

El panel también lee evidencia existente de `work/local-data` y `work/coordinator/browser-data`. Nunca lee ni entrega los archivos de credenciales a través de HTTP. La conexión del modelo se comprueba con la orden de estado de Pi, sin imprimir credenciales.

Cada pulsación de **Iniciar recorrido** crea un lote nuevo de forma explícita. Si detenés un lote con juegos todavía en cola aparece **Continuar juegos pendientes**, que conserva el lote y saltea los juegos ya atendidos. Las operaciones inciertas quedan para revisión. Las sesiones preparadas sirven para revisión; detenelas antes de iniciar un recorrido visual. Ante o compras ausentes se muestran como “Sin Ante” y “Sin compras”. Opciones ambiguas piden inspección y no se marcan silenciosamente como ausentes. Los contadores antiguos de archivos y borradores no desactivan la detección automática del panel.

Los tokens corresponden a llamadas al modelo realizadas y registradas por este panel. No incluyen este chat ni atribuyen el coste de una captura a un recorrido distinto. Los recorridos visuales registran cada llamada real, incluidas las decisiones fallidas. Las llamadas sin métricas se muestran como desconocidas.

## Control visual simple (predeterminado)

El modelo recibe una captura y una memoria breve. Decide cada clic de juego y cómo recorrer normal, Ante y compras; el código no impone su orden ni exige nombres de botones, niveles de confianza, claves de compra o estados del juego. La consigna es conservar la apuesta base y anotar el crédito inicial en la memoria.

Después de un clic se espera la pausa del panel (15 segundos por defecto) antes de la siguiente captura. El modelo puede pedir una espera mayor, por ejemplo durante un bonus, sin llamadas intermedias. También puede solicitar una imagen ampliada. La red HTTP/WS se graba durante las pausas y las decisiones.

Las imágenes se reducen a 640 px por defecto, con opciones 768 y 960; el original se conserva. El código convierte los píxeles indicados por el modelo a coordenadas del navegador. Un listener registra los clics reales, incluidos los que ocurren dentro de iframes, y los guarda junto con los payloads. No se usa el escritorio del usuario.

Los contadores y el cierre son reportados por el modelo (coverage=model-reported), sin presentarlos como verificación independiente del motor. El registro de red se conserva para revisión. Si una operación del navegador falla, el intento queda incompleto y no se repite automáticamente. El botón Detener interrumpe también una pausa.

El ledger y las reglas antiguas se mantienen solo para compatibilidad y pruebas; no se usan en este recorrido del panel.

El botón de análisis manual reutiliza el resultado guardado si el juego, el hash exacto de la imagen, el motor, el modelo y el razonamiento coinciden. Muestra “sin llamada nueva al modelo” y no vuelve a sumar esos tokens. Una imagen distinta o un nivel diferente requiere un análisis nuevo.

## Verificación

Comprobar validación de enlaces, bloqueo de orígenes ajenos, lectura de capturas y trazas históricas, arranque/parada de sesión demo preparada sin tiradas, y la interfaz con Playwright. La apertura del panel no inicia juegos.

La sesión persistente filtra el contexto antes de cada petición: conserva un resumen de cada juego anterior, la memoria actual y una sola imagen reciente. Las capturas originales y la sesión completa siguen guardadas localmente. Un registro context-audit.jsonl permite comprobar cuántos mensajes e imágenes llegan al contexto filtrado. Durante bonuses se sugieren esperas de 20–30 segundos; el modelo decide cuándo necesita volver a mirar. El contador general del panel muestra el histórico acumulado y distingue la entrada de caché.

Antes de la primera consulta, el preparador rechaza cookies opcionales, confirma la edad ya autorizada, abre Play Demo si corresponde y cierra la introducción inicial reconocida. Espera a que la pantalla base tenga controles cargados y estables. No pulsa spin, Ante, compra ni continuaciones de bonus. Si no reconoce la entrada, entrega la captura al modelo; los clics automáticos y la red quedan registrados. La pausa configurada (15 s por defecto) es el mínimo entre acciones del modelo; este puede ampliarla. Los borradores previos migran una vez al valor 15 s.

La memoria compacta conserva también los tres últimos intentos de clic. El modelo recibe observaciones de red duraderas de las compras y las dos últimas respuestas de juego; estas observaciones no obligan a ejecutar una acción ni prueban por sí solas que el bonus haya terminado. Ante, compras y Autoplay se distinguen en la consigna: las funciones ausentes se anotan como no disponibles, sin buscarlas en ajustes de importe o autoplay.

La comunicación con Pi espera eventos sin dejar promesas pendientes si falla el envío; la cancelación libera al llamador y la caída del proceso se detecta mediante consultas de estado sin tokens de modelo. Si se requiere recuperar el transporte, se conserva el archivo/identificador de sesión y no se reejecuta el clic fallido. El panel permanece disponible aunque Pi ya haya terminado.
