import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const nav = fs.readFileSync('ui/components/nav/nav-tabs.js', 'utf8');
const dispatch = fs.readFileSync('ui/components/shared/view-action-dispatch.js', 'utf8');
const redirect = fs.readFileSync('ui/modules/grid/view/grid.js', 'utf8');
const api = fs.readFileSync('ui/modules/aurora/scripts/grid.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

assert.match(view, /const SECTIONS = \['Live', 'Grid', 'Missions', 'Runtime', 'Services', 'LLM', 'Tools', 'MCP'\]/);
assert.match(view, /function GridView\(/);
assert.match(view, /Grid · chats operativos/);
assert.match(view, /Crear misión con estos chats/, 'Grid crea una misión usando los chats visibles');
assert.match(view, /visibleParticipantKeys/, 'Grid deriva participantes desde identidades visibles');
assert.match(view, /async function createMissionFromGrid\(\)/, 'Grid expone creación directa de misión');
assert.match(view, /participants: missionDraftParticipantKeys/, 'la misión nueva usa exactamente los chats seleccionados');
assert.match(view, /status: 'active'/, 'la misión creada desde Grid queda operable de inmediato');
assert.match(view, /if \(mission\?\.id\) setMissionFilter\(mission\.id\)/, 'Grid enfoca automáticamente la misión recién creada');
assert.match(view, /mission:create-from-grid/, 'la creación tiene estado busy propio');
assert.match(view, /missionDraftParticipants/, 'Grid mantiene una selección explícita para el creador de misión');
assert.match(view, /setMissionDraftParticipants\(visibleParticipantKeys\)/, 'al abrir el creador todos los chats visibles empiezan seleccionados');
assert.match(view, /function toggleMissionDraftParticipant\(key\)/, 'cada chat visible puede incluirse o excluirse');
assert.match(view, /missionDraftParticipantKeys\.length\}\/\$\{visibleParticipantKeys\.length\} seleccionados/, 'el creador muestra selección frente al total visible');
assert.match(view, />Todos<\/\$\{Button\}>/, 'el creador puede seleccionar todos los chats visibles');
assert.match(view, />Ninguno<\/\$\{Button\}>/, 'el creador puede limpiar la selección');
assert.match(view, /draftIncluded/, 'las tarjetas reflejan visualmente si pertenecen al borrador');
assert.match(view, /draftIncluded \? 'Excluir' : 'Incluir'/, 'cada tarjeta expone su toggle de participante');
assert.match(view, /const missionDraftTabIds = \[\.\.\.new Set\(visibleNodes/, 'Grid deriva tabs reales del subconjunto seleccionado');
assert.match(view, /missionDraftParticipantKeys\.includes\(String\(node\?\.identity\?\.key/, 'los tabs seleccionados se resuelven por identidad del chat');
assert.match(view, /Abrir seleccionados en workspace/, 'el creador puede acomodar sólo el subconjunto elegido');
assert.match(view, /layoutAction\('open-selection'\)/, 'la acción de selección reutiliza Window layout');
assert.match(view, /abrirWindowLayout\(missionDraftTabIds, missionDraftName\.trim\(\) \|\| 'Selección Grid'\)/, 'workspace de selección usa tabIds existentes y un label útil');
assert.match(view, /!!layout\?\.windows\?\.length \|\| !missionDraftTabIds\.length/, 'workspace seleccionado respeta el guard de layout y selección vacía');
assert.match(view, /!missionDraftParticipantKeys\.length/, 'no se crea una misión sin participantes seleccionados');
assert.match(view, /Vista espacial de endpoints reales/);
assert.match(view, /node\.execution/);
assert.match(view, /identity\.role/);
assert.match(view, /missionFilter/);
assert.match(view, /Tomar writer/);
assert.match(view, /Transferir writer/);
assert.match(view, /Renovar writer/);
assert.match(view, /Liberar writer/);
assert.match(view, /const lease = mission \? leases\?\.\[mission\.id\] \|\| null : null;[\s\S]{0,1200}liberarWriter\(mission\.id, identity\.key, lease\)/,
  'Grid release must use the selected mission lease from nodeAction scope');
assert.match(view, /cancelarEjecucion\(node\.execution\.requestId\)/);
assert.match(view, /abrirEndpoint\(endpoint\.tabId\)/);
assert.match(view, /Window layout/);
assert.match(view, /Abrir misión en workspace/, 'Grid puede acomodar todos los chats reales de la misión');
assert.match(view, /selectedGridTabIds/, 'workspace de misión usa tabIds de endpoints existentes');
assert.match(view, /layoutAction\('open-mission'\)/, 'botón de misión conecta con Window layout');
assert.match(api, /spawn_ai_grid', \{ tabIds, label \}/, 'cliente Window layout acepta pestañas reales');
assert.match(background, /requestedTabIds/, 'extensión distingue layout solicitado con tabIds');
assert.match(background, /chrome\.windows\.create\(\{[\s\S]{0,180}tabId: tab\.id/, 'layout mueve la pestaña real a una ventana de grid');
assert.match(background, /originalWindowId: tab\.windowId/, 'layout conserva ventana original');
assert.match(background, /originalIndex: tab\.index/, 'layout conserva índice original');
assert.match(background, /chrome\.tabs\.move\(w\.tabId/, 'cerrar grid restaura pestañas existentes');
assert.match(background, /mode: 'mission-tabs'/, 'status diferencia workspace de misión de proveedores genéricos');
assert.match(background, /window_layout_already_open/, 'spawn rechaza superponer layouts y evita ventanas huérfanas');
assert.match(view, /!!layout\?\.windows\?\.length/, 'botón de workspace se bloquea mientras otro layout está abierto');
assert.match(view, /registerAIView\(\{[\s\S]*id: 'grid'/);
assert.match(view, /open_grid:[\s\S]*abrirWindowLayout/);
assert.match(view, /close_grid:[\s\S]*cerrarWindowLayout/);

assert.doesNotMatch(nav, /id: 'grid'\s*,\s*label: 'Grilla'/,
  'Grid must no longer be a top-level navigation tab');
assert.match(dispatch, /grid: 'aurora'/,
  'semantic Grid navigation must converge on Aurora Control Center');
assert.match(redirect, /CustomEvent\('aurora:control-section', \{ detail: \{ section: 'Grid' \} \}\)/);
assert.match(redirect, /setTab\('aurora'\)/);

for (const command of ['spawn_ai_grid', 'close_ai_grid', 'ai_grid_status', 'close_ai_grid_window']) {
  assert.ok(api.includes(command), `Window layout compatibility missing ${command}`);
}

console.log('CONTROL_CENTER_GRID_UI_OK');
