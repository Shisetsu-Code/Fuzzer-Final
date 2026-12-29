# Fuzzer Final

MCP for Codex/ChatGPT demo automation. The local mode runs Playwright in a dedicated headless Chromium process and stores jobs, screenshots, coordinate maps and HTTP/WebSocket traces on disk. The separate hosted mode uses Cloudflare and GitHub Actions. Local mode does not call either service.

## Interfaz gráfica local

Abrí **Abrir Fuzzer Local.cmd** con doble clic, o ejecutá `npm run ui:open`. El panel queda en **http://127.0.0.1:8788**. También podés usar `npm run ui` para iniciar el servidor sin abrir el navegador.

Pegá los enlaces de las demos o importá un TXT/JSON y pulsá **Iniciar recorrido**. No se piden cantidades: se prueba una normal, Ante si existe y cada compra o variante encontrada en ese juego. Las funciones ausentes se registran como tales. **Solo cargar para revisar** prepara sesiones sin tiradas. Al seleccionar un juego podés ver su captura, detenerlo, renovar una sesión viva, analizar con Luna o consultar y descargar endpoints, requests, respuestas y coordenadas. Los clics manuales requieren habilitar explícitamente el modo manual.

Pi con GPT-6 Luna y razonamiento `low` es la selección inicial. El panel muestra llamadas y tokens medidos; el refresco de progreso no llama al modelo. Los archivos se conservan en `work/dashboard`, y las capturas anteriores de `work/local-data` aparecen como historial. [Detalles del panel](docs/local-dashboard.md).

## Local Codex MCP (no Cloudflare or GitHub)

From the repository, install dependencies once with `npm ci`, then register this stdio server in `~/.codex/config.toml`:

```toml
[mcp_servers.fuzzer-final-local]
command = 'C:\\Program Files\\nodejs\\node.exe'
args = ['C:\\path\\to\\Fuzzer-Final\\runner\\local-mcp.mjs']
```

Use the actual absolute paths on this machine. Start a new Codex chat after adding the server so it discovers the local tools. The server itself launches a separate headless browser runtime and a local runner with five slots by default. Each job has its own Playwright `BrowserContext`; chats act only on the job IDs returned to them. Screenshots, job state, coordinate maps, and HTTP/WebSocket traces are stored below `work/local-data/`, which Git ignores. No tokens, Cloudflare account, GitHub login, or remote database are used in local mode. The browser connects only to the public demo site URLs submitted through the tool.

Run `npm run runner:local` manually to inspect startup errors. Set `PRELOAD_SLOTS` to change local concurrency, `CHROME_PATH` to choose a dedicated Chrome executable, or `FUZZER_LOCAL_DATA_DIR` to change the local evidence directory.

Local sessions are renewed after five minutes without game activity while parked or waiting for input. Set `SESSION_IDLE_SECONDS` to change this interval. `restart_session(jobId, commandId)` requests a manual renewal; repeat the same command ID to check an uncertain request without restarting twice. Renewal creates a fresh browser context and reloads the public launch page, preserving traces, coordinates and completed coverage. Old observations are invalid after renewal; call `observe` again. A pending or uncertain spin/purchase blocks renewal, so an operation is never replayed by recovery. `status.lastCommand` reports whether a restart completed or was refused. After changing server code, reconnect/restart Codex so its MCP process loads the new version.

Evidence survives on disk when the MCP process exits. Live browser contexts and the in-memory job index do not resume across process restarts.

## Coordinador local por lotes

`npm run coordinate -- --input examples/games.local.json --workers 3` reparte los enlaces entre workers aislados. También acepta un archivo `.txt` con un enlace por línea. `--plan` muestra el lote sin ejecutarlo y `--status` consulta el progreso guardado. La cola, el contexto compartido verificado, los informes de tokens y las capturas quedan en `work/coordinator/`. Codex Luna 6 se llama sólo ante una decisión visual; cargar, esperar y operar controles conocidos no llama al modelo. [Uso y opción Pi](docs/local-coordinator.md).

## Hosted mode

The hosted mode remains separate: its Cloudflare MCP and GitHub Actions runner store evidence in Cloudflare. Do not use `npm run runner` for local-only work; use `npm run runner:local` or the Codex stdio configuration above.

## Uso

1. Conectá `https://fuzzer-final.braian-n-l.workers.dev/mcp` como MCP con OAuth en ChatGPT. La pantalla de autorización pide la clave `ACCESS_TOKEN` del archivo local ignorado `.dev.vars`; no es tu contraseña de GitHub ni Cloudflare. La autorización dura 24 horas.
2. Iniciá **Demo runner** en Actions (o usá el controlador de precarga). Verificá `service_status` y la sesión `ready` antes de llamar al chat; el navegador mantiene cada juego abierto durante la preparación y el recorrido.
3. Pedí `run_games` con los juegos y sus URLs demo. `normalSpins:1`, `anteSpins:1`, `buyAll:true`, `speed:4` son los valores predeterminados.
4. Usá `observe`: las pantallas conocidas avanzan solas. En `needs_input`, ChatGPT ve la captura y envía `act` con coordenadas normalizadas del **viewport completo**, el `observationId` actual y un `commandId` único. Reintentar una llamada incierta conserva el mismo ID. `resume` devuelve el control al motor. Para un canvas desconocido, ChatGPT completa el recorrido y usa `finish_game` con un resumen explícito de lo comprobado.
5. `export_game` entrega mapa de controles y acciones con secuencia, estado, capturas y endpoints. `get_trace` entrega los payloads HTTP/WS de cada acción. Las trazas grandes se descargan de la ruta autenticada indicada.

## Preparar antes de llamar a GPT

El flujo preferido es **runner online → demo precargada → chat → operaciones**.

`node scripts/prewarm.mjs examples/prewarm-pragmatic.json` verifica presencia real del navegador, inicia el workflow si falta, prepara las demos y espera hasta que exista una sesión `ready`. Guarda los IDs en `work/prepared-jobs.json`. El controlador hace esa espera antes de enviar la tarea a un chat.

Por MCP: `service_status` informa presencia y sesiones; `prepare_games` precarga un trabajo por juego y reutiliza preparaciones repetidas. Cada sesión guarda carga/intro, captura y controles, y espera en BASE/idle sin comenzar giros, Ante ni compras. GPT recibe el `jobId` ya preparado y usa `act {kind:"resume",commandId:"...",jobId:"..."}` para comenzar su suite en el mismo navegador. Si usa `run_games` para ese único juego con la misma configuración, también reutiliza la sesión lista.

El pool precarga dos sesiones por defecto (`PRELOAD_SLOTS`, configurable en las variables del repo): permite preparar otro juego mientras el primero espera o trabaja. Cada juego tiene contexto, comandos y heartbeat propios. No existe una barrera que espere a preparar todo el catálogo antes de entregar la primera sesión lista. Los runners anteriores no pueden tomar trabajos de preparación.

Una pantalla desconocida queda `needs_input`, nunca `ready`. Un error de preparación permanece señalado hasta una intervención explícita. Los presupuestos opcionales de ejecución comienzan al activar la sesión, no mientras espera preparada. El navegador conserva las sesiones durante la vida del runner; un reinicio o vencimiento de sesión requiere comprobar de nuevo la preparación.

```json
{"games":[{"id":"gates-of-olympus","url":"https://www.pragmaticplay.com/en/games/gates-of-olympus/"}],"speed":4,"normalSpins":1,"anteSpins":1,"buyAll":true}
```

El arranque programado puede tardar varios minutos. Para arranque inmediato desde `run_games`, configurar opcionalmente en el Worker `GITHUB_DISPATCH_TOKEN`: token fino limitado a **este repo**, permiso Actions:write. No copiar un token personal de acceso general. Un runner ya activo toma el trabajo en aproximadamente 2 segundos. Los límites de GitHub Actions siguen aplicando.

## Qué se guarda

- **D1:** trabajos, estado/heartbeat, órdenes con deduplicación, controles y rectángulos, secuencia de acciones e índice `transport + method/direction + endpoint`.
- **R2 privado:** JPEG antes/después y traza JSON por acción. Incluye URL completa, método, cabeceras sin Authorization/Cookie, body de request y response, código HTTP, frames WS enviados/recibidos, timestamp y acción asociada. Payloads binarios usan base64; se conserva su longitud y cualquier truncamiento.
- Las continuaciones automáticas conservan coordenadas y captura anterior dentro de la acción que abrió el bonus.
- Los parámetros de sesión del demo permanecen en evidencia privada. Un endpoint guardado no garantiza replay en otra sesión: se necesita una sesión fresca del proveedor. No se ejecuta replay HTTP automático.

No se publican trazas ni capturas como artifacts de un repo público. El runner mantiene copia temporal local para recuperar evidencia si una subida falla; termina con error, sin repetir el clic.

## Alcance real

Adaptador inicial para el runtime público de Pragmatic y controles DOM. Otros canvas y variantes no reconocidas usan la visión de ChatGPT en la misma sesión: no hay promesa de reconocimiento universal. `completed` se limita a las acciones descubiertas/comprobadas; una pantalla desconocida, un timeout o una captura sin controles no demuestra ausencia de compras.

Motor de animación 1x/2x/4x/8x instalado antes de cargar el juego. Acelera timers, RAF, Web Animations y el reloj Date de JavaScript del demo para motores que lo usan en sus animaciones; no acelera la red, TLS ni el servidor. Si un juego no tolera el reloj virtual (incluida expiración de sesión calculada por el cliente), usar 1x. Una ronda activa sigue mientras haya progreso, con pausa visual tras `stallSeconds` sin cambios de fase, tráfico de juego ni contadores de tiradas/premio (45s predeterminado, configurable; no declara éxito). La animación decorativa del fondo no cuenta como progreso. Las capturas se actualizan durante el recorrido. `observe` refresca una pantalla pausada; los clics rechazan imágenes de más de 15s. Se informa el motivo de espera. Reiniciar un runner pierde el navegador: un heartbeat viejo requiere investigar el trabajo y crear otro explícitamente; no se repite una compra incierta.

No hay corte interno predeterminado por minutos, número de pasos o espera de ChatGPT. Si se desean, `run_games` y `prepare_games` admiten `maxGameMinutes`, `maxSteps` e `inputTimeoutMinutes` explícitos. Un runner totalmente ocioso espera diez minutos (`RUNNER_IDLE_MINUTES`; 0 lo mantiene conectado); una sesión preparada o activa no se cierra por ese tiempo de inactividad. El workflow conserva su límite externo de GitHub Actions de 6 horas; si lo alcanza, la tarea queda interrumpida, nunca completa por haber vencido el tiempo.

Hosts iniciales: demos oficiales de Pragmatic. Otros proveedores requieren agregar sus hosts demo exactos a `DEMO_HOSTS` del Worker. No usar cuentas, cookies importadas, URLs de caja o casinos con dinero real.

## Desarrollo y despliegue

Node 22+, `npm ci`, `npm run check`, `npm test`; `npx playwright install chromium`; `npm run test:browser`. `npm run deploy` publica el Worker; `npm run db:migrate` aplica el esquema. `node scripts/configure.mjs` genera secretos nuevos solo si `.dev.vars` no existe, los carga al Worker y configura el token de runner en GitHub. Necesita sesiones válidas de Wrangler/GitHub CLI. No modifica otros proyectos.

Las credenciales no se versionan. La DB y bucket son dedicados a Fuzzer Final. La especificación corta y el plan están en `docs/implementation.md`.

Proveniencia: la extracción Pragmatic y el reloj se adaptaron de `Shisetsu-Code/hybrid-cloud-fuzzer`, repositorio del mismo propietario. El control persistente, MCP y almacenamiento se implementaron aquí.

El panel local automatiza la entrada reconocida y usa control visual antes de cada clic de juego, con imágenes compactas de 640 px y ampliación solicitada por el modelo. Conserva imágenes originales, coordenadas transformadas, apuesta inicial y tokens reales por llamada. Las animaciones se esperan sin consultar al modelo. Ver [panel local](docs/local-dashboard.md).

## Qwen local como observador visual (experimental)

En el dashboard, "Visión del recorrido" permite elegir "Qwen local describe → GPT decide". Necesita Ollama con `qwen3-vl:8b-instruct` en `http://127.0.0.1:8081`. No se descargan modelos automáticamente. El modo usa una sesión persistente de Pi y un juego por vez.

Qwen recibe el área del juego, devuelve textos y cajas, y el programa convierte sus coordenadas al viewport original. GPT recibe esa descripción y los IDs q1, q2, etc., sin la imagen. Las etiquetas son pistas, no decisiones ni confirmación de cobertura. Si Qwen falla o GPT solicita detalle, se envía una captura de respaldo en la siguiente consulta habitual. La evidencia registra `imageSent` y la fuente de percepción. Las capturas y resultados Qwen permanecen locales.

Pruebas: `node scripts/test-qwen-perception.mjs` usa capturas archivadas de la validación local; consume GPU y no hace clics. En la primera muestra, el recorte del juego mejoró la ubicación de controles, pero hubo errores de etiquetas. No se presupone ahorro: medir tokens totales y latencia del pipeline. El primer ensayo comparado ahorró sólo alrededor de 1% de tokens y añadió unos 11–13 segundos de visión local por observación.
