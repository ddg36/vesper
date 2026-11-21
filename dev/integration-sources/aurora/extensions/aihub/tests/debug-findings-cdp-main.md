# Hallazgos CDP de ChatGPT principal

Fecha de inspección: 2026-08-20.

Target principal confirmado por CDP: `https://chatgpt.com/c/6a85552c-c030-83e9-97cb-5fcb2a0c926f`. El tabId obtenido desde `chrome.tabs.query` fue `1394011372`; el target CDP actual varía tras recargas.

La pestaña contiene un último turno de ChatGPT con `turnId` `8b9dc887-51bc-4278-8ba8-5f634efa319c`. El código visible se expone como `<pre>` con encabezado visual `JSON` y contenido `{"tool":"aurora_help","args":{}}`; el texto plano capturado por `textContent` es `JSON{"tool":"aurora_help","args":{}}`.

Antes de la corrección, el camino de diagnóstico con `driver.leerTurno()` devolvía texto vacío y el parser devolvía `{ok:false,error:null}`. El relay semántico `p.observe.readAssistant(turno)` sí reconstruía:

```json
{"tool":"aurora_help","args":{}}
```

El `tool_snapshot` corregido del service worker, ejecutado contra el target principal mediante `AuroraCdpDeliver.deliver({targetId, targetUrl, op:'tool_snapshot'})`, devolvió `hallazgo.ok: true`, `tool: aurora_help`, `args: {}`, el `turnId` correcto y el código bruto correcto.

El problema posterior fue distinto: al consultar `_vigiliaWatchParaOwner({tabId:1394011372,frameId:0})` en el service worker, el resultado fue `watch:null`. La función `cliente.vigilar()` sólo se invoca desde `ciclo.js` dentro de `alEmpezar()`, y `alEmpezar()` sólo se conecta al sensor legacy. Con `autoridad:'cdp_authoritative'`, `ciclo.js` selecciona `sensor: { generando:()=>false, armado:()=>false, ... }` en vez de crear el sensor, por lo que no se inicia ningún ciclo ni se envía `VIGILIA_CDP_WATCH`.

El código de `cliente.vigilar()` envía `activation:'generation_start'`, `persistent:true` y baseline del ciclo. El background rechaza cualquier watcher sin esa activación. Por tanto, el snapshot CDP ya funciona, pero la pestaña principal no tiene watcher activo que observe `generating=true -> false` y ejecute la tool.

## Resultado posterior a la corrección

Se añadió en `content-scripts/vigilia/arranque.js` un bootstrap CDP que llama una vez a `cliente.vigilar({ id: 'background_recovery', ... })` después de crear el ciclo. No ejecuta el snapshot histórico: `_vigiliaMonitorCdp` conserva `lastGenerating`, `generationSeen` y el requisito `false -> true -> false`.

Después de recargar la extensión y la pestaña principal, CDP confirmó un watcher activo para el tabId `1394011372`: `persistent:true`, `cycleScoped:true`, `recovered:true`, `aborted:false`, con baseline del turno actual.

Se envió por CDP una instrucción de prueba y `AuroraCdpDeliver` devolvió `insert.ok:true` y `submit.ok:true`. Durante el sondeo, el watcher observó `generating:true`, luego un turno nuevo con tool válida (`tool:bash`, `args` objeto), y la conversación mostró posteriormente un mensaje de usuario `[tool:bash OK · 284 ms]`, demostrando que la ruta principal ya puede capturar, ejecutar y devolver feedback.

El log también mostró un fallo separado del indicador visual: `vigilia_cdp_watch_indicator_error: ReferenceError: payload is not defined`. No impidió el watcher ni la ejecución, pero debe revisarse como bug secundario del indicador.
