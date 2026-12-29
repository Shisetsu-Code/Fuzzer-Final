# Button Browser dentro de fuzzer-final-local

El MCP local incorpora DOM/Pixi y botones fijos de `button-browser`, con la
revisión exacta guardada en `vendor/button-browser/UPSTREAM.json`. Usa la misma
sesión Playwright y el mismo grabador HTTP/WS. No inicia Pi ni consulta una API
de visión. Cada conexión conserva su instancia y cada juego su contexto.

El modo por defecto del MCP es `visualOnly: true`: **el chat decide todas las
acciones y cuándo terminó una operación**. Los coordinadores antiguos solicitan
explícitamente `visualOnly: false` y mantienen su comportamiento anterior.

En Codex se configura como `fuzzer-final-local`; sus herramientas aparecen con
el prefijo `fuzzer_final_local`. Si una conexión anterior no muestra `buttons`,
hay que reconectar el MCP o abrir un chat nuevo. `service_status` de la versión
nueva devuelve `version: 0.4.0` y `features.buttonBrowser: true`.

## Recorrido mínimo

1. `prepare_games` con una lista `games: [{id, url}]`, `visualOnly: true` y
   `speed: 1`. Esperar `needs_input`, observar y activar con `act kind=resume`.
2. `observe includeImage=true` para reconocer el juego. Las capturas son de
   768 px; las coordenadas del detector corresponden al viewport de 1280×720.
3. `buttons action=verify commandId=...`: tres lecturas, separadas por dos
   segundos. Se ejecuta sólo cuando el operador lo pide. Puede enviar
   `excludeLabels` para omitir etiquetas exactas ya juzgadas irrelevantes.
4. `act kind=click targetId=bN observationId=... commandId=...`: usar el ID de
   la observación actual. El MCP resuelve el punto y comprueba su vigencia.
5. Para un control estable, `buttons action=pin buttonId=bN name=...`
   con el `observationId` vigente. Devuelve un fijo `fN`, utilizable después
   con `act targetId=fN`. Comprueba contexto y recorte sin repetir detección.
6. `observe includeImage=false` devuelve texto; `observe buttonId=bN` devuelve
   sólo el recorte pedido. La observación normal no ejecuta detección. Tras
   una acción se incluye una imagen si no hay posiciones dinámicas verificadas,
   salvo que se pida explícitamente texto. Guardar un fijo no adjunta su recorte.
7. `act kind=wait pauseSeconds=30` actualiza la captura sin detector ni LLM.
   Los clics esperan 30 segundos por defecto. `waitForResult=false` sólo encola;
   de otro modo devuelve el estado tras la ejecución. Ante timeout consultar
   estado y conservar el mismo `commandId`, sin reenviar con otro identificador.
8. `finish_game` conserva una conclusión declarada por el operador. `stop`
   conserva el recorrido incompleto. Un botón tocado no implica operación hecha.

`roundResolved: true` declara explícitamente que la operación **anterior** ya
terminó, a partir de la revisión del chat. No usarlo para ocultar incertidumbre.
`restart_session` rechaza reinicios si queda una acción sin resolver; conserva
la evidencia y los fijos guardados al crear la nueva sesión.

Si la detección está vacía o inestable se puede actuar mediante coordenadas
normalizadas `x/y` de la captura: no bloquea el juego ni demuestra que esté
completo. No reutilizar IDs dinámicos después de cambios de pantalla. Los fijos
no prueban visibilidad sólo por estar disponibles: el clic compara su recorte.

## Verificación realizada

`node test/local-buttons.integration.js` comprueba guardas, idempotencia,
fijos sin detección adicional, reinicio y payloads HTTP. Se verifica además WS
real con payload binario en `node test/recorder-ws.integration.js`. La suite
completa pasó 133 pruebas más los ensayos de navegador y la comprobación de
sintaxis.

Prueba real: Aloha King Elvis, una tirada normal por fijo, apertura de compras
por fijo y cierre por ID. Se detectaron 26 controles; una selección explícita
quedó en cinco y aproximadamente 1.530 caracteres sin imagen. El giro duplicado
con el mismo commandId no se repitió. La sesión de prueba se detuvo después;
no se certifica cobertura completa ni se compraron los bonus de esta prueba.

Informe: `work/button-browser-local-result.json`. Evidencias: `work/bb-live/`.
El menor tamaño de salida no es una medición de ahorro total de tokens. El chat
operador sigue consumiendo tokens y necesita imágenes para interpretar cambios.

## Corrección de superficies y prueba Play’n GO

Los contenedores no semánticos que alojan un canvas, reciben eventos y abarcan
la mayor parte de la escena se reportan como `nonButtonSurfaces`, no como
botones. No obtienen ID ni se pueden guardar como fijos. El nodo sigue
participando en la oclusión. Se conservan botones HTML semánticos y textos
explícitos de tocar/clicar para continuar. Prueba:
`node test/button-surfaces.integration.js`.

`observe region={x,y,width,height}` devuelve sólo ese recorte del viewport CSS,
sin adjuntar la pantalla completa ni ejecutar detección. Permite leer saldo,
resultado o una introducción animada. Para un botón verificado se mantiene
`observe buttonId=bN`. No confundir una superficie de pantalla completa con
un recorte de botón.

Prueba real completada: Rise of Olympus Origins, una tirada normal a apuesta 1
y saldo 25000 → 24999. Once controles individuales verificados antes y después.
Se recibieron sólo recortes de introducción, giro y saldo en la sesión exitosa.
Hubo una captura completa de rescate en el intento anterior de Tower Run,
detenido sin apuestas antes de corregir el detector. Informe y límites:
`work/playngo-crops-result.json`. No se midió ahorro total de tokens.

## Salida filtrada y pantalla completa opcional

La salida visual predeterminada de observe y buttons verify es una lámina con
recortes individuales, ID y etiqueta. Se ocultan controles auxiliares conocidos
(ayuda, sonido, menú, velocidad y ajuste de apuesta); las funciones desconocidas
se conservan, igual que compras y Ante Bet. Los IDs originales no cambian.
Las superficies grandes no incorporan el fondo del juego a la lámina.

- `observe {jobId, imageMode:"full"}`: pantalla completa cuando hace falta contexto.
- `observe {jobId, imageMode:"elements"}`: lámina filtrada (predeterminado).
- `observe {jobId, imageMode:"none"}`: sólo texto.
- `observe {jobId, includeAuxiliary:true}`: también los controles auxiliares.
- `observe {jobId, buttonId:"b1"}`: sólo el recorte solicitado.

No se envía una pantalla completa automáticamente cuando falta detección.
Los originales y las trazas HTTP/WS permanecen archivados en local.
Una conexión MCP ya abierta necesita reconectarse para cargar esta versión.

## Compatibilidad comprobada — 26 de octubre de 2026

MCP local 0.5.1. Consultar `provider_support {}` para obtener esta matriz
sin abrir juegos. Una URL admitida sólo permite abrir una demo; no significa
que el motor gráfico exponga botones DOM/Pixi. Ninguno de estos estados
certifica que se hayan explorado todas las compras del proveedor.

| Proveedor | Resultado de la muestra |
| --- | --- |
| playngo | **working_sample**. Rise of Olympus Origins: 11 controles Pixi; lámina filtrada con giro. Intro animada requiere recorte o coordenadas. Una tirada ya comprobada anteriormente. |
| bgaming | **partial**. Aloha King Elvis, Wild Tiger 2: Aloha: 26 controles, giro y compra aislados. Wild Tiger 2: juego cargado y en base, cero controles detectados. No generalizar al proveedor. |
| nolimit_city | **partial**. Xways Hoarder 2: Detecta spin y nolimitBonusMenu en base. Se observó un falso contenedor general; corrección para iframe verificada con navegador de prueba. No se ejecutaron compras ni giros en esta prueba. |
| pragmatic | **not_detected_sample**. Gates of Olympus: Juego alcanzó pantalla base; sólo IDs de la web anfitriona. No detectó giro, Ante ni compra del canvas en esta muestra; usar imagen completa/recortes y coordenadas. |
| playtech | **not_detected_sample**. Wheel of the Titan: Juego cargado; sólo control DOM de sonido, no los controles del juego. Se abrió el diálogo inicial de apuesta; no se cambió ni confirmó la apuesta. |
| belatra | **not_verified**. Yo-ho-ho 2048: Carga recuperada después del fallo de captura y confirmación de edad. Juego bajo el pliegue; verificación inestable por enlace animado de la web. No certifica controles del juego. |
| rubyplay | **not_verified**. Ocean/Ancient Greece: Stampede Rush Trident: Sólo verificación de edad y cookies del sitio. No se comprobó la detección dentro del juego. |
| redtiger | **not_verified**. Wild Circus: Sólo web de Evolution, cookies y LAUNCH GAME. No se comprobó detección dentro de la demo. |
| yggdrasil | **load_pending**. Wilhelm Tell: Spinner de carga tras la espera inicial; cero controles. No se demuestra incompatibilidad del detector. |
| ka_gaming | **blocked**. Symphony Fantasia: Verificación de Cloudflare; sólo enlaces de privacidad/Cloudflare. No se intentó eludirla ni se alcanzó el juego. |

Los giros y compras de Aloha y el giro de Play’n GO pertenecen a las pruebas
anteriores conservadas. El sondeo de diez proveedores de esta revisión y su
seguimiento sólo cargaron pantallas, retiraron introducciones/consentimientos
y verificaron botones. Las sesiones se detuvieron al terminar la inspección;
ese estado técnico de parada no es un fallo de juego ni un recorrido completo.

### Uso recomendado desde otro chat

1. `service_status {}` y `provider_support {}`.
2. `prepare_games {visualOnly:true,speed:1,games:[{id:"rise",url:"https://released.playngonetwork.com/casino/ContainerLauncher?pid=2&gid=riseofolympusorigins&lang=en_GB&practice=1&channel=desktop&demo=2"}]}`.
3. Guardar el jobId. Cuando esté needs_input, `buttons {jobId,commandId:"verify-1",action:"verify"}`.
4. Si sólo devuelve navegación del sitio, una intro o nada, pedir
   `observe {jobId,imageMode:"full"}`. `observe` lee la última captura guardada;
   para actualizarla usar `act` de tipo wait o una nueva verificación explícita.
5. Activar con `act {jobId,kind:"resume",commandId:"activate",imageMode:"none"}`.
   Una activación renueva la observación; verificar de nuevo antes de usar bN.
6. Usar IDs actuales o coordenadas revisadas, conservando commandId ante dudas.
   Por defecto, los clics esperan 30 segundos. El LLM decide el estado del juego
   y si terminó la exploración; la detección es una guía.

`includeAuxiliary:true` restaura controles conocidos ocultos por el filtro.
`imageMode:"full"` siempre conserva la salida de pantalla completa opcional.
No se agregan llamadas de visión ni se pierde el archivo original local.

### Repetir el sondeo

`node scripts/probe-local-buttons.mjs work/provider-buttons-probe-NUEVO`

Usa `shared/button-probe-games.json`, cuatro contextos independientes y el MCP
real por stdio. No pulsa controles del juego ni resuelve barreras de entrada;
la captura debe revisarse antes de clasificar compatibilidad. Guardar en una
carpeta nueva para conservar resultados anteriores. No ejecuta recorridos completos.

Se corrigió la captura que fallaba durante una redirección: hasta tres lecturas,
con una pausa breve, sólo para errores de cambio de contexto. Nunca repite clics.
También se extendió la exclusión de superficies generales a contenedores iframe.

## Play’n GO: controles animados (0.5.2)

El criterio anterior exigía que cada recorte mantuviera prácticamente los mismos
píxeles. Rechazaba continueBtn, el giro pulsante y controles de introducción aunque
su identidad, posición y estado no hubieran cambiado. Las sesiones locales del
host oficial released.playngonetwork.com ahora aceptan esa animación visual:

- Conservan tres muestras, identidad, etiqueta, tipo, geometría y estado habilitado.
- Antes de un clic DOM se valida el mismo elemento, punto y oclusión.
- Antes de un clic Pixi se vuelve a inspeccionar el motor y se exige el mismo
  objeto/ruta, etiqueta, tipo, posición, punto y estado. Un cambio rechaza el clic.
- Los controles de visión y los botones fijos guardados siguen usando el criterio
  de píxeles. Para un botón que pulsa conviene usar su ID dinámico, no una plantilla fija.
- Ningún clic se repite al fallar la validación. El operador decide finalización.

También se excluyen contenedores generales del canvas con role=button cuando no
tienen etiqueta accesible propia; sus botones hijos se mantienen disponibles.

`node scripts/probe-playngo-buttons.mjs work/playngo-prueba-NUEVA` comprueba
Rise of Olympus Origins, 3 Blades & Blessings y Tower Run Treasure Steps. Usa
continueBtn, espera 30 segundos y guarda recortes y pantalla completa para revisión.
No pulsa giros normales ni compras, y no presupone que una guía introductoria
adicional sea la pantalla base. Los HAR facilitados sirven para identificar las
demos; no se reproducen sesiones ni solicitudes capturadas.

Resultado real de la corrección: Rise of Olympus Origins y 3 Blades & Blessings
entregaron spinBtn aislado y aceptaron continueBtn por ID. En Tower Run Treasure
Steps se recibió y verificó el recorte correcto del giro como control DOM anónimo;
el clic por ID retiró la tarjeta inicial GO Ultra y el saldo seguía en 25000.00.
Queda una indicación contextual de GO Ultra. Esta prueba comprueba navegación y
recortes, no todas las opciones ni una exploración completa de los tres juegos.
Informe: `work/playngo-button-fix-result.json`. Evidencias: `work/playngo-animation-check-30s/`
y `work/playngo-tower-tutorial-check/`. La corrección requiere reconectar el MCP
para que las sesiones nuevas utilicen 0.5.2. No afecta a sesiones ya abiertas.

## Familias de controles — 0.5.3

La familia se obtiene de la estructura real, no del título ni de posiciones:
`pixi.components` para componentes con eventos de botón, `pixi.handler` para
manejadores de interacción, `pixi.events` para listeners, y `dom.react` para
manejadores React. DOM nativo y controles con atributos de datos se distinguen
también. Cada botón informa `family`, `labelSource` y, en Pixi, `geometrySource`.
No se invocan handlers ni getters para clasificarlos. Los desconocidos se conservan.

Los nombres salen de componentes/escena o de atributos como `data-id`; no se
usan hashes CSS ni tablas de nombres de juegos. La geometría Pixi usa el hitArea
explícito cuando existe, evitando sumar efectos decorativos al recuadro del botón.
La familia describe el mecanismo de detección, no certifica cobertura completa.

Auditoría completa frente al filtro: Rise y 3 Blades detectaron 13 controles cada
uno. Antes del arreglo Book of Dead fallaba por geometría decorativa variable;
después la entrada quedó estable y aparecieron 13 controles. Tower combina React
y Pixi: el giro pasó de “button 7” a `acn-spin`, y se recuperó `toggle_frame`.
Se guardan capturas completas y todos los controles para comprobar estas diferencias.
Evidencias en `work/playngo-family-audit/`, `work/control-family-diagnostics-fixed/`
y `work/playngo-families-mcp/`. No son recorridos completos de compras o bonus.

Resultado final del sondeo 0.5.3: Book of Dead, Rise of Olympus Origins y
3 Blades & Blessings: 13 controles cada uno. Tower Run: 8 controles después de
la guía y una tirada demo (saldo 25000 → 24999): seis DOM/React y dos Pixi.
`toggle_frame` es el icono de información; `toggle.toggleButton` es el interruptor
GO Ultra, comprobados contra la pantalla completa y sus recortes individuales.
La falta del interruptor durante la guía no se declaró ausencia de la función.
Informe final: `work/playngo-families-result.json`. Recortes de Tower:
`work/playngo-tower-family-round/after-round-elements.png` (todos) y
`work/playngo-tower-family-round/after-round-filtered.png` (predeterminado).
Estas pruebas no certifican todas las pantallas, compras ni variantes del proveedor.

## Lote ELK local

ELK admite páginas oficiales `/games/<slug>/` y el lanzador público del editor
con `mode=demo` y `operatorid=44`. El MCP resuelve el enlace de lanzamiento dentro
del navegador; el chat recibe sólo la página pública, sin parámetros de sesión.
El arranque de Buffalo Toro y su primera tirada normal se comprobaron durante
el lote de 25 (`work/elk25/manifest.json`). En esta muestra el canvas no expuso
IDs de botones: el chat utiliza la opción de imagen completa y coordenadas
revisadas. No se afirma soporte de recortes por familias para ELK.
El avance real queda en `work/elk25/chat-state.json`, con el threadId, jobs,
errores y resultados; HTTP/WS y capturas quedan en su subcarpeta browser-data.
