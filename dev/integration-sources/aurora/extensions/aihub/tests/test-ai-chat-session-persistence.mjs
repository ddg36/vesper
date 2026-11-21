import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = file => fs.readFileSync(file, 'utf8');
const bridge = read('extensions/aihub/aurora-bridge.js');
const aiChat = read('ui/modules/ai-chat/view/ai-chat.js');
const cloud = read('ui/modules/ai-chat/scripts/chat/cloud.js');
const slider = read('ui/components/aurora-slider.css');
const cloudCss = read('ui/components/ai-chat/ai-chat.composer-cloud.css');
const emptyState = read('ui/components/ai-chat/AuroraSessionEmptyState.js');
const sessionDeck = read('ui/components/ai-chat/AuroraSessionDeck.js');
const gemini = read('extensions/aihub/content-scripts/vigilia/dom/proveedores/gemini.js');

assert.doesNotMatch(bridge, /translate3d\(-200vw,-200vh,0\)/,
  'estacionar NO debe trasladar el iframe fuera del viewport — Chromium throttlea iframes cross-origin que no intersectan (chequeo geométrico, no de opacity)');
assert.match(bridge, /iframe\.style\.opacity = '1'/,
  'estacionar debe mantener opacity:1 (visible/real para el navegador) — se oculta con z-index negativo debajo de Aurora, no con opacity ni moviendo posición, por si algún heurístico de throttling también mira opacity/visibility computada');
assert.match(bridge, /if \(parked\) \{[\s\S]*?iframe\.style\.zIndex = '-1'/,
  'estacionar debe mandar el iframe detrás de Aurora con z-index negativo, no ocultarlo por opacity/transform');
assert.match(bridge, /if \(hidden\) \{[\s\S]*?if \(!f\.__auroraHasUsefulRect\)[\s\S]*?\} else \{[\s\S]*?f\.style\.width = \(r\.width \/ requestedZoom\)[\s\S]*?f\.style\.height = \(r\.height \/ requestedZoom\)/,
  'el parking debe conservar el viewport útil y el proveedor visible debe respetar el zoom opcional sin reducir su viewport interno');
const llmActivity = bridge.match(/function applyLlmFrameActivity\(iframe\) \{[\s\S]*?\n  \}/)?.[0] || '';
assert.ok(llmActivity, 'debe existir applyLlmFrameActivity');
assert.doesNotMatch(llmActivity, /iframe\.style\.display = 'none'/,
  'despertar un proveedor LLM no debe pasar su iframe por display:none');
assert.match(aiChat, /AURORA_LLM_PANES_PARK/,
  'cambiar de vista debe estacionar, no destruir, las sesiones');
assert.doesNotMatch(aiChat, /AURORA_LLM_PANES', panes: \[\]/,
  'el desmontaje visual de AI Chat no debe vaciar el registro de panes');
assert.match(cloudCss, /cloud-panel\.cloud-panel-hidden[\s\S]*height: auto !important/,
  'el modo oculto debe conservar visible el selector de sesiones');

assert.match(aiChat, /if \(mostrandoCloud\) \{[\s\S]*m\._paneId !== activePaneId/,
  'la conversación Cloud visible debe filtrar estrictamente por paneId');
assert.match(aiChat, /mostrandoCloud = cloudVisible && !deckLocalSelected/,
  'seleccionar Lyria debe cambiar la conversación activa sin usar el tamaño del panel como identidad');
assert.match(aiChat, /_paneId: activePaneId/,
  'los mensajes hidratados deben pertenecer a la sesión activa');
assert.match(cloud, /sincronizarHiloConDB\(aiId, url, turnos, paneId\)/,
  'la sincronización espontánea debe conservar la identidad del pane');
assert.match(cloud, /_paneId: paneId, _toolDraft/,
  'los mensajes sincronizados deben quedar correlacionados con su sesión');
assert.match(aiChat, /aiChat_external_active_tab_v1[\s\S]*aiChat_external_active_target_v1/,
  'la tab externa activa debe sobrevivir remontajes y poder recuperarse por proveedor + URL');
assert.match(aiChat, /if \(id\.startsWith\(localPrefix\)\) \{[\s\S]*setActiveExternalTabId\(null\);[\s\S]*setActiveExternalTarget\(null\);/,
  'al volver a una sesión local debe olvidarse también el target externo persistido');
assert.match(aiChat, /setDeckLocalSelected\(false\);[\s\S]*setActiveExternalTabId\(null\);[\s\S]*setActiveExternalTarget\(null\);[\s\S]*seleccionarCloudSession\(id\)/,
  'al cambiar a una sesión Cloud no debe quedar un target externo fantasma que pueda revivir después');
assert.match(aiChat, /session\?\.isExternalTab[\s\S]*setActiveExternalTabId\(session\.id\);[\s\S]*setActiveExternalTarget\(\{ id: session\.id, provider: session\.provider/,
  'la selección directa de una tab externa debe persistir su identidad en el mismo evento');
assert.match(aiChat, /if \(!response\?\.ok\) \{[\s\S]*setTimeout\(discover, 2500\)[\s\S]*return;/,
  'un fallo transitorio de descubrimiento no debe vaciar tabs ni cambiar de proveedor');
assert.match(aiChat, /aurora:cloud-sync-hilo[\s\S]*snapshot\.url[\s\S]*session\.provider/,
  'los espejos CDP de tabs reales deben sincronizar sus conversaciones con la DB');
assert.match(aiChat, /cloudConversationHistory[\s\S]*\/db\/llm\/cloud\/conversaciones[\s\S]*Conversaciones Cloud/,
  'el historial debe combinar chats locales y conversaciones de cada proveedor Cloud');
assert.match(aiChat, /abrirConversacionHistorialCloud[\s\S]*urlOverride: url/,
  'una conversación Cloud histórica debe poder restaurarse en una sesión del proveedor correcto');
assert.match(aiChat, /data-testid="aurora-sync-cloud"[\s\S]*sincronizarCloudActual\(\)[\s\S]*Modo Avatar/,
  'el botón superior de sincronización debe quedar junto a Nuevo chat y Modo Avatar');
assert.match(aiChat, /\$\{\(mostrandoCloud \|\| mostrandoExternalTab\) && html`<button\s*\n\s*data-testid="aurora-sync-cloud"[\s\S]*disabled=\$\{cloudSyncing \|\| activeCloudGenerating\}/,
  'sincronizar sólo aparece para una conversación Cloud y se deshabilita mientras sincroniza o genera');
assert.match(aiChat, /kind === 'internal' \|\| kind === 'tool_result'[\s\S]*_internal: true/,
  'resultados e internos sincronizados no deben entrar al contexto de compactación');
assert.match(cloud, /clasificarTurnoCloud[\s\S]*kind: 'tool_result'[\s\S]*kind: 'tool_call'[\s\S]*kind: 'dialogue'/,
  'la sincronización debe distinguir diálogo, calls y resultados de Aurora');
assert.match(cloud, /export async function sincronizarConversacionCloud[\s\S]*conversationCloudCdp[\s\S]*sincronizarHiloConDB/,
  'el botón debe capturar la conversación por CDP y persistirla en Aurora');
assert.match(cloud, /export function tituloConversacionCloud[\s\S]*replace\([\s\S]*return t\.slice\(0, 80\)/,
  'la sync debe derivar un título limpio de document.title (sin el nombre del proveedor)');
assert.match(cloud, /return \{ \.\.\.result, url: syncedUrl, turns: turnos\.length, kinds, title: titulo \}/,
  'sincronizarConversacionCloud debe devolver el título de la conversación');
assert.match(aiChat, /const nombreSesionCloud = session => \{[\s\S]*session\.title \|\| session\.label[\s\S]*Tab · \$\{session\.title\}/,
  'la pestaña del deck muestra el título del iframe; una tab real se prefija "Tab · "');
assert.match(aiChat, /getLabel=\$\{nombreSesionCloud\}/,
  'el deck usa nombreSesionCloud para el label de cada sesión');
assert.match(aiChat, /item\.paneId === paneId \? \{ \.\.\.item, url: result\.url, convId: stored\.id, title: result\.title/,
  'al seguir al iframe, la sesión Cloud debe adoptar el título de su conversación');

assert.match(aiChat, /stop_settle_start: \['working', 'Trabajando'\]/,
  'stop_settle_start no debe parpadear como estado técnico');
assert.match(slider, /is-working[\s\S]*color: #f59e0b/,
  'trabajando debe usar el punto naranja');
assert.match(slider, /is-idle[\s\S]*aurora-success/,
  'disponible debe usar el punto verde');
assert.match(aiChat, /requestId: detail\.requestId/,
  'el estado de cada sesión debe conservar el ID de la tool');

assert.match(aiChat, /aiChat_new_session_kind_v1/,
  'el selector inferior debe persistir sólo la plantilla de la próxima sesión');
assert.match(aiChat, /const agregarSesionDesdePlantilla[\s\S]*newSessionKind === 'local'[\s\S]*crearCloudSession\(newSessionKind/,
  'el + inferior debe ser el único creador para Lyria y proveedores Cloud');
// Dedup de sesiones: dos crearCloudSession seguidos no deben producir dos
// "ChatGPT 3" ni dos panes sobre el mismo hilo.
assert.match(aiChat, /const _creandoCloudRef = useRef\(\[\]\)/,
  'crearCloudSession debe rastrear las sesiones en vuelo (aún no publicadas por setCloudSessions)');
assert.match(aiChat, /const combinadas = \[\.\.\.cloudSessions, \.\.\.enVuelo\][\s\S]*combinadas\.filter\(item => item\.provider === provider\)\.length \+ 1/,
  'el índice de proveedor cuenta estado + en-vuelo, no sólo el estado viejo');
assert.match(aiChat, /if \(esHiloConcreto\(url\)\) \{[\s\S]*combinadas\.find\(s => s\.provider === provider && urlBase\(s\.url\) === urlBase\(url\)\)[\s\S]*return existente/,
  'un hilo concreto ya abierto en una sesión no crea otra — se reusa');

// El textarea del composer crece con el contenido hasta un tope, luego scrollea.
assert.match(aiChat, /const ajustarAltoComposer = useCallback\(\(\) => \{[\s\S]*el\.style\.height = 'auto';[\s\S]*Math\.min\(el\.scrollHeight, COMPOSER_MAX_ALTO\)/,
  'el composer debe auto-crecer con scrollHeight hasta COMPOSER_MAX_ALTO');
assert.match(aiChat, /ref=\$\{bindComposerTextarea\}/, 'el textarea usa el ref que ajusta su alto');
assert.match(aiChat, /onInput=\$\{e => \{[\s\S]*ajustarAltoComposer\(\)/, 'onInput reajusta el alto');
assert.doesNotMatch(aiChat, /onAdd=\$\{agregarCloudSession\}/,
  'el Session Deck superior no debe conservar el + creador antiguo');
assert.doesNotMatch(aiChat, /local-ai-session-strip|<\$\{AuroraSlider\}/,
  'Lyria no debe conservar una segunda franja de sesiones separada de Cloud');
assert.doesNotMatch(aiChat, /\[\{ id: LOCAL_DECK_ID, paneId: null/,
  'no debe existir una pestaña Lyria ficticia sin chat real');
assert.match(aiChat, /abrirMenuCloud\(e\.currentTarget\.getBoundingClientRect\(\), 'active-session'\)/,
  'cada sesión Cloud debe exponer su propio selector de proveedor/URL');
assert.match(aiChat, /convId: null,[\s\S]*setCloudHistorialPropio\(\[\]\)/,
  'cambiar el proveedor de una sesión debe cortar la identidad del hilo anterior');

assert.match(gemini, /reintento = setTimeout[\s\S]*textoRetenido[\s\S]*sendRetenido/,
  'Gemini debe recuperar un click perdido sólo con el feedback intacto');
assert.match(aiChat, /newSessionKind === 'local'[\s\S]*\? assistantName/,
  'la plantilla local debe identificarse con el nombre configurado del asistente');
assert.match(aiChat, /variant=\$\{sinSesiones \? 'none' : \(\(mostrandoCloud \|\| mostrandoExternalTab\) \? 'cloud' : 'local'\)\}/,
  'el estado inicial debe distinguir deck vacío, sesión local y destinos Cloud o Tab');
assert.match(aiChat, /disabled=\$\{sinSesiones\}/,
  'el compositor no debe crear implícitamente una sesión cuando el deck está vacío');
assert.match(cloudCss, /cloud-panel\.no-sessions[\s\S]*display: none/,
  'el deck vacío no debe duplicar la bienvenida debajo del lienzo principal');
assert.match(emptyState, /variant === 'none'[\s\S]*Sin sesiones abiertas[\s\S]*const isCloud = variant === 'cloud'/,
  'el componente reutilizable debe ofrecer variantes explícitas para vacío y Cloud');

assert.doesNotMatch(aiChat, /const hidden =[^;]*duoMenuOpen/,
  'abrir el configurador Duo no debe estacionar ni hacer desaparecer el proveedor que queda detrás');
assert.match(bridge, /channel = 'provider'[\s\S]*AURORA_LLM_MENU_PICK', id: u\.id, channel/,
  'los menús flotantes del host deben aislar sus eventos por canal');
assert.match(aiChat, /const duoDeckTab[\s\S]*isDuo: true[\s\S]*const deckTabs/,
  'los dos participantes deben proyectarse como una sola pestaña Duo sin desmontar sus panes físicos');
assert.match(sessionDeck, /tabs = sessions[\s\S]*session\.statuses[\s\S]*aurora-session-deck__visibility[\s\S]*aurora-session-deck__remove/,
  'el deck debe soportar estados conjuntos y colocar visibilidad inmediatamente antes de cerrar');
assert.match(sessionDeck, /session\.isDuo[\s\S]*session\.members\.map[\s\S]*onMemberSelect\?\.\(member\.id/,
  'cada participante de una pestaña Duo debe ser un control independiente que enfoca su pane físico');
assert.match(aiChat, /members: duoMemberSessions\.map[\s\S]*onMemberSelect=\$\{memberId => seleccionarSesionDeck\(memberId\)\}/,
  'la proyección Duo debe conservar la identidad real de cada participante al cambiar la cámara');
assert.match(aiChat, /const \[chatsHydrated[\s\S]*if \(!chatsHydrated\) return;[\s\S]*normalizarDuoConfig/,
  'la configuración Duo persistida no debe invalidarse antes de hidratar las sesiones locales');

console.log('OK — sesiones persistentes, aisladas y estados correlacionados');
