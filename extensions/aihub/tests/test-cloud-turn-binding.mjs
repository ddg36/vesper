import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');
const cloudCdp = read('ui/components/shared/cloud-cdp.js');
const deliver = read('extensions/aihub/background/cdp-deliver.js');
const aiChat = read('ui/modules/ai-chat/view/ai-chat.js');
const schema = read('src/db/schema.sql');
const migration = read('src/db/connection.py');
const api = read('src/db/routes/llm.py');

assert.match(cloudCdp, /regenerateCloudCdp\(aiId, targetUrl = '', paneId = '', tabId = null, turnId = ''\)/);
assert.match(cloudCdp, /'regenerate', \{ turnId: String\(turnId \|\| ''\) \}/);
assert.match(cloudCdp, /editTurnCloudCdp\(aiId, \{ original = '', texto = '', turnId = '' \}/);
assert.match(cloudCdp, /'edit_turn', \{ original, texto: nuevo, turnId: String\(turnId \|\| ''\) \}/);
assert.match(deliver, /p\.act\.regenerateLast\(\$\{JSON\.stringify\(payload \|\| \{\}\)\}\)/);
assert.match(aiChat, /msg\._providerTurnId \|\| ''/);
assert.match(aiChat, /provider_turn_id/);

const cloudScript = read('ui/modules/ai-chat/scripts/chat/cloud.js');
assert.match(cloudScript, /turnId: String\(message\.turnId \|\| message\.id \|\| ''\)/,
  'la sincronización debe conservar el id de turno del proveedor de cada mensaje leído por CDP');
assert.match(cloudScript, /const existente = \(turnId && guardadosPorTid\.get\(String\(turnId\)\)\) \|\| guardadosPorClave\.get\(clave\)/,
  'el dedup debe usar primero el id de turno estable, no sólo el contenido volátil del primer');
assert.match(cloudScript, /function cerrarTarjetaToolPendiente\(paneId, resultado, convId\)[\s\S]*status: resultado\.status, output: resultado\.output/,
  'el resultado de una tool debe cerrar la tarjeta del tool_call pendiente, no apilar otra');
assert.match(cloudScript, /if \(resultado && !yaEnPantalla\.has\(clave\)\) \{[\s\S]*cerrarTarjetaToolPendiente/,
  'el resultado de tool se pinta aunque soloPersistir esté activo (enviarACloud no lo pinta)');
assert.match(cloudScript, /_cloudRunReciente\.set\(paneId, Date\.now\(\)\);[\s\S]*sincronizarConversacionCloud\(\{ aiId, url, paneId, tabId: null \}\)/,
  'al terminar el turno cloud debe dispararse un sync inmediato para traer el resultado a su tarjeta');
const toolVisualSrc = read('ui/components/shared/cloud-tool-visual.js');
assert.match(toolVisualSrc, /export function separarToolDraft/,
  'separarToolDraft debe ser fuente única en cloud-tool-visual (stream + hidratación de DB)');
assert.doesNotMatch(cloudScript, /^function separarToolDraft/m,
  'no debe quedar una copia local de separarToolDraft en cloud.js');
assert.match(cloudScript, /import \{[^}]*separarToolDraft[^}]*\} from '\.\.\/\.\.\/\.\.\/\.\.\/components\/shared\/cloud-tool-visual\.js'/,
  'cloud.js debe importar separarToolDraft del módulo compartido');
assert.match(aiChat, /if \(String\(m\.kind \|\| ''\) === 'tool_call'\) \{[\s\S]*separarToolDraft\(m\.contenido\)[\s\S]*_toolDraft: draft/,
  'un tool_call hidratado desde DB debe reconstruir la tarjeta nativa, no revivir como bloque JSON');
assert.match(aiChat, /resultadoDeCall\.set\(cloudHistorialPropio\[i\]\.id, detectarToolResultado/,
  'la tarjeta hidratada debe fusionar el tool_result siguiente como su salida');
assert.match(aiChat, /function agruparTurnoAgenticoCloud\(mensajes[\s\S]*_piTurn: \{ blocks \}/,
  'los mensajes assistant+tool consecutivos de una sesión agéntica cloud deben colapsarse en UN turno con bloques');
assert.match(aiChat, /const _visiblesAgrupados = \(mostrandoCloud && !convergedActive\)\s*\?\s*agruparTurnoAgenticoCloud/,
  'el agrupado agéntico se aplica al render de la sesión cloud');
assert.doesNotMatch(aiChat, /cloud-activity cloud-activity--/,
  'la card flotante "ChatGPT 4 / Razonando" se reemplazó por el estado en la cabecera del turno');
assert.match(aiChat, /function RolProveedor\(\{ label, trabajando[\s\S]*class="role-spin"[\s\S]*<\$\{Icon\} name="cloud"/,
  'el icono del rol proveedor es spinner SVG mientras trabaja y nube cuando termina');
assert.match(aiChat, /trabajando=\$\{esTurnoTrabajando\}\s*\n\s*estado=\$\{cloudStatusDisplay\}/,
  'el turno cloud pasa su estado de trabajo al RolProveedor');
assert.match(schema, /provider_turn_id TEXT/);
assert.match(migration, /_mig_cloud_message_identity/);
assert.match(api, /provider_turn_id: Optional\[str\] = None/);
console.log('CLOUD_TURN_BINDING_OK');
