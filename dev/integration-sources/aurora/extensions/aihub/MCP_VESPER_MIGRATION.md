# Aurora MCP -> Vesper MCP: pendientes antes de migrar

Estado: **plan / pendientes**, no una migración ya realizada.
Actualizado: 2026-10-26. Fuente de la lista: inspección del código de Aurora
más pruebas manuales con Aurora MCP, Chrome/Helium CDP y una pestaña Vesper.

## Por qué mantener Aurora mientras tanto

Aurora (Python) permite iterar rápidamente en el bridge del navegador y el
MCP sin recompilar el servidor Rust de Vesper en cada cambio. El primer build
de Vesper en WSL desde `/mnt/c` fue especialmente lento. **No forzar la
migración completa de la extensión ni desactivar Aurora antes de que Vesper
ofrezca una experiencia de desarrollo suficientemente estable.**

Estrategia: conservar Aurora como banco de pruebas de las integraciones y
migrar contratos y funciones probadas a Vesper, no hacer una traducción línea
por línea. Mientras dure la transición, el servicio que controle el navegador
debe estar claramente identificado para no duplicar órdenes ni aprobaciones.

## Comprobaciones observadas

- CDP `127.0.0.1:9222` respondía y enumeraba pestañas cuando las herramientas
  dependientes de la extensión devolvieron temporalmente «CDP está conectado
  pero la extensión WebSocket no está conectada». Tener CDP o la extensión
  activada **no** significa tener una sesión WebSocket lista para atender el MCP.
- Sin cambiar el código, una prueba posterior de `aurora.tabs.list` enumeró
  pestañas correctamente y coincidió con los targets tipo `page` de CDP.
  El incidente fue **intermitente**: no se determinó todavía si lo causó un
  reinicio del service worker, autenticación, una sesión equivocada, latencia
  del servidor o una reconexión de WebSocket.
- `aurora.browser.tabs` enumera las pestañas del workspace/agente, no todas
  las pestañas del usuario. Que devuelva `[]` puede ser correcto; documentar
  esa diferencia en nombres, descripciones y resultados MCP.
- Con la conexión recuperada, `aurora.browser.read` leyó la página de Music y
  `aurora.browser.screenshot` devolvió una imagen PNG real; las capturas
  permitieron verificar visualmente correcciones en Vesper.
- Los permisos del navegador importan: después de cambiar o refrescar una
  pestaña, una acción puede requerir un `aurora.tabs.list` actualizado antes
  de volver a operar con su `tab_id`.

## P0 — Conectividad, identidad, seguridad y errores

- [ ] **Estados separados:** exponer estado del servidor MCP, gateway CDP,
  extensión instalada/conectada, WebSocket con handshake `EXT_HELLO`, token,
  `browser_instance_id`, `extension_session_id`, latido reciente y sesión
  autorizada. Diferenciar desconectado, sin permisos, sesión ambigua y timeout.
- [ ] **Reintentos controlados:** asegurar una reconexión automática verificable
  tras reinicios de service worker, navegador y servidor. El `background.js`
  ya tiene ping/pong y watchdog con `chrome.alarms` cada 30 s; medir por qué
  se pierde la sesión y el tiempo real hasta volver a estar operativo.
- [ ] **Selección determinista:** impedir que el MCP elija accidentalmente
  otra extensión/instancia o use IDs de una conexión anterior; invalidar los
  caches de sesión y de pestaña al reconectar.
- [ ] **Observabilidad segura:** diagnóstico del último `HELLO`/`PONG`,
  generación del WebSocket, razón del cierre, latencia de órdenes, timeout y
  tasa de errores, sin exponer tokens ni contenidos de páginas privadas.
- [ ] **Permisos:** preservar las autorizaciones por usuario y navegador. Una
  alternativa CDP nunca debe saltarse el requisito de autorización del
  browser ni convertir un listado interno de targets en acceso a pestañas
  privadas. Las órdenes con efecto y CDP arbitrario mantienen sus aprobaciones.
- [ ] **Mensajes accionables:** explicar qué componente falta, qué se comprobó
  y si conviene esperar reconexión, elegir instancia, recargar extensión o
  iniciar CDP; no confundir «extensión habilitada» con «MCP operativo».

## P1 — Herramientas consistentes para navegador

- [ ] **Inventario de pestañas:** separar claramente «pestañas del usuario» y
  «pestañas creadas por el agente»; incluir instancia, sesión, ID, URL
  autorizada y estado. No asumir que `tab_id` de Chrome = `target_id` de CDP.
- [ ] **Lecturas con degradación segura:** valorar fallback a CDP **solo**
  cuando exista autorización equivalente explícita, y únicamente para lecturas
  soportadas. Si no la hay, devolver un error claro en vez de forzar acceso.
- [ ] **Capturas como producto MCP:** conservar MIME, dimensiones, viewport,
  `tab_id`, identidad del browser y datos binarios correctos de screenshot;
  probar que el cliente recibe un bloque de imagen renderizable, no un JSON
  con texto/base64 que no puede mostrar.
- [ ] **Acciones sobre un snapshot:** `read`, `click`, `type`, `screenshot`
  deben identificar la misma pestaña y notificar si la referencia caducó;
  evitar clicks sobre un DOM/viewport cambiado.
- [ ] **Pruebas del menú contextual y botones gráficos:** poder diagnosticar
  interacción real por CDP y validar el resultado con captura, no solo con
  eventos o el estado del botón.
- [ ] **Esquema estable:** especificar capacidades y errores de transporte
  del MCP de forma versionada para que el servidor Rust pueda sustituir
  gradualmente al Python sin romper clientes ni la extensión Chromium.

## P2 — Pruebas de aceptación y portado incremental

- [ ] Batería automática: CDP activo + WebSocket ausente; extensión activa sin
  handshake; timeout de `EXT_CMD`; reconexión; varias ventanas/navegadores;
  pestaña cerrada; `tab_id` obsoleto; token expirado; usuario no autorizado.
- [ ] Smoke test real: `tabs.list` -> `browser.read` -> `browser.screenshot`
  -> comprobar URL, metadatos, píxeles y permiso de interacción. Repetir tras
  reiniciar únicamente la extensión o únicamente el servidor.
- [ ] Mantener un registro de tests, comandos de reproducción y latencias
  para que la migración reproduzca el **comportamiento** probado, no solo
  firmas de herramientas.
- [ ] Migrar por etapas: primero contratos y observabilidad, después listado
  y lecturas, luego imágenes y acciones autorizadas, por último proveedores
  y automatizaciones más complejas.
- [ ] Definir un criterio de corte: no retirar el backend/bridge Python hasta
  que Vesper pase las pruebas en Windows y Linux/WSL y funcione con CDP,
  extensión, reconexión, imágenes y aprobaciones reales.

## Referencias de código de Aurora

| Pieza | Ubicación actual |
|---|---|
| Selección de sesión de extensión, `ext_cmd` y WebSocket | `src/ext/router.py` |
| CDP único y compartido | `src/browser/cdp_gateway.py` |
| Endpoints CDP y aprobaciones | `src/browser/cdp_router.py`, `src/mcp/approvals.py` |
| `tabs.list`, `browser.tabs`, lectura y screenshot | `src/tools/builtin.py` |
| Reintentos, watchdog, `HELLO`/`PONG` de la extensión | `extensions/aihub/background.js` |
| Transporte MCP Python | `src/mcp/`, `scripts/aurora_mcp_stdio.py` |
| Pruebas de extensión existentes | `extensions/aihub/tests/` |

## Relación con el futuro workspace Chat + Terminal de Vesper

El MCP fiable servirá también para que un agente pueda mirar el resultado
visual de su trabajo. El diseño del workspace unificado, con un panel de
**actividad del agente (solo lectura)** y una **terminal PTY del usuario
(interactiva)**, se describe en el repositorio Vesper en
[`CHAT_TERMINAL_WORKSPACE.md`](../../../vesper/docs/ai-chat/CHAT_TERMINAL_WORKSPACE.md).

**Importante:** el flujo de actividad del agente no equivale a una sesión PTY:
son eventos de Pi asociados a cada llamada, con comando, salida, error y
estado. No simular que Pi está escribiendo en la terminal del usuario ni
compartir implícitamente la entrada estándar.
