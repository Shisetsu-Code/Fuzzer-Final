# Workflow visual local multiproveedor

El dashboard acepta demos individuales de Pragmatic, Belatra, BGaming, RubyPlay,
Yggdrasil, Red Tiger, KA Gaming, Nolimit City y Playtech. La política de entrada
está en `shared/local-demo.js`. La lista admite dominios y rutas concretos, y los
lanzadores directos deben indicar FUN/demo/offline según el proveedor.

El runner remoto y su contrato original no se modifican. El recorrido genérico
se realiza en `VisualCoordinator`: el LLM interpreta la captura y decide cada
acción y la finalización. Los controles y recibos especializados de Pragmatic
no se aplican a otros proveedores. HTTP y WebSocket se conservan desde la
apertura, incluidas pestañas nuevas, con coordenadas y trazas por acción.

`testerSpinLaunch` convierte el símbolo de Playtech al lanzador offline utilizado
por Tester Spin. Una portada compartida no identifica un juego: los registros
de Games Global que sólo contienen `/Products` quedan pendientes de un enlace
demo individual. No se inventa una URL ni se marca cobertura completada.

Lote iniciado: `work/tester-spin-multiprovider-latest.json`. Incluye identidad de
origen, resultado pendiente, URL original, URL de lanzamiento, selección y
registros bloqueados. El dashboard de este lote usa `http://127.0.0.1:8789` y
`work/dashboard-multiprovider`. El lote anterior de Pragmatic sigue en 8788.
No se reescriben los resultados históricos de Tester Spin.

Configuración: Pi, `gpt-6-luna`, low, un worker, sesión persistente, 768 px,
velocidad 1x, pausa 30 segundos, visión directa. El manifiesto guarda el runId.
Los monitores y auditores existentes aceptan su prefijo y leen `root` y
`dashboardUrl` del manifiesto para consultar la instancia correcta.

Validación: suite de tests y comprobación de sintaxis; además,
`node test/multiprovider.integration.js` comprueba dos proveedores con navegador
real y servidor simulado, una pestaña nueva, coordenadas y payload HTTP sin
llamar a un modelo. El arranque real de BGaming se verifica por separado en el
dashboard; estas pruebas no certifican disponibilidad de las 333 demos.
