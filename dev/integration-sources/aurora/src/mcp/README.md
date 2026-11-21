# Aurora MCP — flujo agéntico multiagente

**Endpoint:** `http://127.0.0.1:7779/mcp` (Streamable HTTP, MCP 2025-11-25).
**stdio:** `scripts/aurora_mcp_stdio.py` (puente al mismo servidor central).

No existe `multitool` ni `tool_sequence` en el catálogo MCP. Cada herramienta es
una llamada independiente `tools/call` con su propio `id`. En stdio,
un JSON-RPC por línea; no se envían arrays de batch. Las respuestas pueden
llegar en distinto orden: se correlacionan por `id`.

## Ejecución

1. Iniciar Aurora (puerto 7779). El adaptador stdio **requiere** ese servidor.
2. Conectar mediante un cliente MCP compatible; el servidor entrega
   `Mcp-Session-Id` en `initialize`. **Una pestaña/URL no es una IA.**
   Cada agente debe preferir una sesión MCP independiente o enviar
   `X-Aurora-Agent-Id: <identificador-estable-de-esa-IA>` en todos sus POST.
   En el puente stdio se admite `params._meta["aurora/agentId"]`: el
   adaptador lo reenvía como cabecera, sin alterar el payload de la tool.
   Este identificador solo separa recursos/cancelaciones; la autorización
   sigue dependiendo del token y de `Mcp-Session-Id`.
3. Una petición `tools/call` ocupa una cuota; `ping`, `initialize`,
   `tools/list` y cancelación no esperan por herramientas pesadas.
4. La notificación `notifications/cancelled` con `requestId` cancela solo
   la llamada de su propia sesión. `DELETE /mcp` termina esa sesión.
5. Una desconexión de stdio termina la sesión HTTP y cancela su trabajo.

**Política actual:** 12 ejecuciones globales, 3 por agente, 128 esperando
como máximo, 16 esperando por agente. Reservas por tipo: 8 lecturas,
3 modificaciones, 3 procesos, 2 operaciones de navegador, 4 otros.
Lecturas del mismo archivo pueden ser paralelas; lecturas y escrituras
compiten por un bloqueo lector/escritor y un escritor en espera tiene prioridad
sobre lectores posteriores. Ediciones del mismo archivo y acciones de una misma
pestaña se serializan. La cola puede adelantar trabajos de recursos
independientes sin reordenar operaciones sobre el mismo recurso. El orden
se basa en un contador de llegada (no en la resolución del reloj de Windows).
Colas round-robin entre agentes; se rechaza la sobrecarga explícitamente.
Cada petición tiene plazo máximo de espera en cola (lectura: 12 s,
escritura: 30 s, proceso: 45 s, navegador: 25 s, otras: 30 s).
La expiración NO empieza a contar el timeout de ejecución: son plazos
independientes. Los rechazos temporales JSON-RPC incluyen `error.data` con
`retryable: true` y `retryAfterMs: 1000`. Los IDs JSON-RPC externos
**no son IDs globales de ejecución**: sin identidad explícita de IA, cada
POST `tools/call` tiene un scope de consulta generado por Aurora. Dos IAs
que comparten URL, sesión, ID y argumentos ejecutan dos consultas distintas.
Con `X-Aurora-Agent-Id`, las retransmisiones idénticas de **la misma IA**
reutilizan el resultado en vuelo; diferentes IAs nunca se deduplican.
Las cancelaciones ambiguas de una sesión compartida sin identificador de
IA no se aplican a ciegas para no cancelar trabajo ajeno. Las cuotas no se
pueden eludir inventando agentes: se mantienen por sesión autenticada.

**Seguridad:** los identificadores pertenecen a una sesión autenticada.
Las herramientas no publicadas con `mcp` en sus tags no pueden invocarse.
Las siete herramientas antiguas de depuración y gestión de procesos
ya no se publican ni se pueden invocar como tools externas;
`aurora.services.health` se publica como diagnóstico de solo lectura; sus mecanismos internos (permisos, salud y seguridad) se conservan.
Se mantiene la política de aprobaciones en operaciones sensibles.

**Compatibilidad antigua:** `/mcp/rpc` sigue accesible. Cuando el llamador no
incluye `Mcp-Session-Id`, cada POST recibe identidad de petición independiente,
pero comparte cuotas por usuario/IP. Esto evita que dos agentes locales con el
mismo `id` se bloqueen mutuamente. La cancelación de otras peticiones exige
una sesión explícita. Se recomienda migrar a `/mcp`.

Al terminar una sesión se cancelan también las aprobaciones que todavía no
entraron a la cola; una autorización tardía no puede reactivar esa llamada.

**Tareas automáticas:** la primera llamada a una herramienta real (`bash`,
`read`, `aurora.browser.*`, etc.) crea automáticamente una tarea y arranca su
reloj sin que la IA invoque `aurora.task.start`. Aurora infiere tipo y objetivo
tentativo de la herramienta; el llamador puede especificar opcionalmente
`params._meta["aurora/taskObjective"]` y `params._meta["aurora/taskType"]`.
El `taskId` y el estado del reloj permanecen en metadatos; no se insertan
banners ni instrucciones automáticas de start/finish en el contenido.
Las respuestas conservan `_meta["aurora/task"]` con inicio, tipo,
objetivo y duración acumulada. `aurora.task.status` permite consultar el estado;
`aurora.task.start` queda solo como alternativa manual. `params._meta["aurora/taskId"]`
permite separar tareas concurrentes del mismo agente.

**Progreso de cada herramienta:** `_meta["aurora/toolProgress"]` devuelve
`name`, `durationMs`, `taskElapsedMs` (desde el inicio de la tarea) y
`status` (`ok`/`error`); `_meta["aurora/task"]` incluye `completedCalls`,
`failedCalls` y `lastCall`, sin modificar `content[0]` ni agregar banners.
Al ejecutar `aurora.task.finish`, su `content[0]` es un informe JSON final
con `elapsedMs`, totales de llamadas/errores y un historial acotado de hasta
256 herramientas, con `truncated` cuando la tarea fue más extensa. Este
informe pertenece exclusivamente a la herramienta de cierre.
`aurora.task.finish` rechaza el cierre con error JSON-RPC `-32602` mientras
`toolCalls > completedCalls`, sin bloquear el servidor. Los fallos de ejecución
se contabilizan aun cuando la herramienta devuelve una excepción JSON-RPC.


La hora de inicio automática corresponde a la primera tool, no al mensaje del
usuario. La tarea termina al llamar `finish`, no al entregar la respuesta
final al usuario. No se infiere cuándo una IA dejó de trabajar; una tarea sin
`finish` permanecerá abierta hasta su limpieza por inactividad (24 horas).
La identidad del agente debe permanecer estable entre llamadas y las tareas
residen en memoria del servidor, sin persistencia tras su reinicio.

**Reloj contextual:** cada respuesta `tools/call` incorpora únicamente
`_meta["aurora/timing"]["responseReturnedAt"]` (ISO 8601, con offset) justo
al preparar su devolución por HTTP. El adaptador stdio actualiza esa hora al
escribir la respuesta en stdout. `callStartedAt`, `processingFinishedAt` y
`processingElapsedMs` registran el procesamiento de la solicitud y NO deben
confundirse con `responseReturnedAt`. La hora exacta de recepción dentro de
la IA no puede certificarse sin un acuse del cliente. El texto real de cada herramienta se combina en un único bloque situado primero;
los bloques de imagen/recurso se conservan. Los relojes no agregan texto.

**Observabilidad:** `GET /mcp/status` devuelve ejecuciones, espera,
rechazos, expiraciones de cola, latencias p95 globales y métricas por tipo
de herramienta (`lane_metrics`) para detectar contención. La persistencia
de sesiones utiliza reemplazo atómico de archivo para tolerar caídas.
`/mcp` verifica `MCP-Protocol-Version` y el `Accept` explícito conforme
a Streamable HTTP, manteniendo compatibilidad con clientes sin cabecera.

## Desarrollo y comprobación

Ejecutar desde la raíz de Aurora:

```sh
.venv-windows/Scripts/python.exe src/tests/test_mcp_agentic_core.py
.venv-windows/Scripts/python.exe src/tests/test_mcp_dispatch_performance.py
.venv-windows/Scripts/python.exe src/tests/test_mcp_pi_tools.py
.venv-windows/Scripts/python.exe src/tests/test_mcp_contention_regressions.py
.venv-windows/Scripts/python.exe src/tests/test_mcp_http_contract.py
.venv-windows/Scripts/python.exe scripts/test_mcp_stdio_bridge.py
.venv-windows/Scripts/python.exe scripts/test_mcp_duplicate_id_unit.py
.venv-windows/Scripts/python.exe scripts/test_mcp_http_duplicate_id.py
.venv-windows/Scripts/python.exe extensions/aihub/tests/test-aurora-process-tools.py
node extensions/aihub/tests/test-vigilia-varias-tools-coordinador.mjs
.venv-windows/Scripts/python.exe scripts/benchmark_mcp_multiagent.py
.venv-windows/Scripts/python.exe scripts/benchmark_mcp_real_pi.py
.venv-windows/Scripts/python.exe scripts/test_mcp_real_cancellation.py
```

El último test crea temporalmente un servidor aislado en el puerto 7789,
conecta dos agentes stdio y confirma que usan el mismo planificador.

Vigilia, el protocolo de automatización de la extensión, es distinto de MCP:
retiene su parser `{tool,args}` para chats que no soportan function calling;
convierte cada objeto en una petición individual al backend. Las lecturas
contiguas corren en paralelo; operaciones con efectos conservan barreras.

**Alcance:** un único proceso servidor Aurora. Si se habilitan múltiples
workers de Uvicorn, la coordinación distribuida requerirá un planificador
externo; no ejecutar múltiples workers como si compartieran estas cuotas.
GET-SSE opcional y la versión 2026-07-28 no se anuncian como soportadas.
Una orden `bash` arbitraria puede modificar cualquier archivo: sus efectos
no se infieren automáticamente para crear bloqueos de archivo. Los agentes
deben coordinar cambios sobre recursos compartidos. El MCP tampoco ofrece
transacciones distribuidas o ejecución exactamente una vez tras un apagón.
Una nueva negociación de sesión no debe confundirse con permiso para
reintentar escrituras cuyo resultado anterior se desconoce.
