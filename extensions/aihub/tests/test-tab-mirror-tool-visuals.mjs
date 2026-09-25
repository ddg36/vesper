import assert from 'node:assert/strict';
import fs from 'node:fs';

// El espejo CDP de una tab real (mode "tab") pintaba las tools de la nube
// como bloque JSON crudo en vez de tarjeta nativa: sus mensajes llegan
// crudos {role, content}, sin el 'kind' clasificado que sí tiene el
// historial hidratado desde DB. Y tampoco se agrupaban en un solo turno.

const aiChat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');

assert.match(aiChat, /function reconstruirVisualesCloud\(mensajesCrudos, \{ paneId \} = \{\}\) \{/,
  'debe existir el reconstructor de tool_call\\/tool_result para mensajes crudos del mirror de tabs');
const reconstruir = aiChat.slice(
  aiChat.indexOf('function reconstruirVisualesCloud'),
  aiChat.indexOf('const CLOUD_SESSION_INBOX_MAX'),
);
assert.match(reconstruir, /separarToolDraft\(f\.contenido\)/,
  'debe detectar el tool_call vía separarToolDraft, igual que la hidratación de DB');
assert.match(reconstruir, /detectarToolResultado\(f\.contenido\)/,
  'debe detectar el tool_result vía detectarToolResultado');
assert.match(reconstruir, /if \(esResultado\(f\)\) return; \/\/ se fusiona en la tarjeta de la call/,
  'el resultado no debe pintarse suelto: se fusiona en la tarjeta de su tool_call');
assert.match(reconstruir, /_via: 'cdp-tab-mirror'/);

// El mapeo que arma externalTabMessages debe pasar por el reconstructor.
assert.match(aiChat, /messages: reconstruirVisualesCloud\(conIds, \{ paneId: sessionId \}\)/,
  'setExternalTabMessages debe reconstruir las tarjetas antes de guardar el snapshot');

// El agrupado agéntico (un turno = un bloque) debe reconocer los mensajes
// del mirror de tabs, no sólo los de paneId embebidos ('direct-ai').
assert.match(aiChat, /m\._via === 'pi-tool' \|\| m\._via === 'direct-ai' \|\| m\._via === 'cdp-tab-mirror'/,
  'esParteDeTurno debe incluir cdp-tab-mirror para agrupar el turno de una tab real');

// visibleMessages en modo tab también debe pasar por agruparTurnoAgenticoCloud,
// no sólo por el pane embebido.
assert.match(aiChat, /const visibleMessages = \(mostrandoExternalTab && !convergedActive\)\s*\n\s*\? agruparTurnoAgenticoCloud\(\s*\n\s*externalTabMessages\[activeExternalSession\.id\]\?\.messages \|\| \[\],/,
  'el modo tab debe agrupar sus mensajes en un turno, igual que el pane embebido');

console.log('TAB_MIRROR_TOOL_VISUALS_OK');
