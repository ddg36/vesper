import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const api = fs.readFileSync('ui/modules/aurora/scripts/missions.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

assert.match(view, /const SECTIONS = \['Live', 'Grid', 'Missions', 'Runtime', 'Services', 'LLM', 'Tools', 'MCP'\]/);
assert.match(view, /function MissionsView\(/);
assert.match(view, /Nueva misión/);
assert.match(view, /Crear misión/);
assert.match(view, /Objetivo persistente/);
assert.match(view, /participant\.key/);
assert.match(view, /node\?\.identity\?\.key/);
assert.match(view, /offline ·/);
assert.match(view, /value="active"/);
assert.match(view, /value="paused"/);
assert.match(view, /value="done"/);
assert.match(view, /eliminarMision\(mission\.id\)/);
assert.match(view, /function duplicateMission|async function duplicateMission/, 'Missions permite duplicar una misión existente');
assert.match(view, /status: 'paused'/, 'la copia nace pausada para evitar ejecución accidental');
assert.match(view, /participants: \[\.\.\.\(mission\.participants \|\| \[\]\)\]/, 'la copia conserva el equipo');
assert.match(view, /for \(const step of mission\.steps \|\| \[\]\)/, 'la copia recrea los steps');
assert.match(view, /status: 'todo', result: ''/, 'los steps duplicados reinician progreso y resultados');
assert.match(view, /await eliminarMision\(clone\.id\)/, 'una copia parcial se limpia si falla la recreación');
assert.match(view, />\$\{busy === `duplicate:\$\{mission\.id\}` \? 'Duplicando…' : 'Duplicar'\}<\/\$\{Button\}>/, 'cada misión expone acción Duplicar');
assert.match(view, /usePersistedState\('aurora_mission_templates', \[\]\)/, 'las plantillas viven en el estado durable de Aurora');
assert.match(view, /function saveMissionTemplate\(mission\)/, 'una misión existente puede guardarse como plantilla');
assert.match(view, /steps: instructions\.map\(instruction => \(\{ instruction \}\)\)/, 'la plantilla guarda sólo instrucciones portables');
assert.match(view, /Plantillas de misión/, 'Nueva misión expone el selector de plantillas');
assert.match(view, /participantes y responsables se eligen de nuevo/i, 'la UI deja claro que la plantilla no arrastra identidades');
assert.match(view, /for \(const step of selectedTemplate\?\.steps \|\| \[\]\)/, 'crear desde plantilla recrea sus Steps');
assert.match(view, /agregarPasoMision\(created\.id, \{ instruction, assigneeKey: '' \}\)/, 'los Steps de plantilla nacen sin assignee');
assert.match(view, /setSelectedTemplateId\(''\)/, 'la plantilla activa se limpia después de crear');
assert.match(view, /await eliminarMision\(created\.id\)/, 'si falla una creación desde plantilla se limpia la misión parcial');
assert.match(view, /Guardar plantilla/, 'cada misión puede convertirse en plantilla');
assert.match(view, /Eliminar plantilla/, 'las plantillas persistidas pueden borrarse');
assert.match(view, /function missionReportMarkdown\(mission, participantMap\)/, 'Missions construye un reporte Markdown estructurado');
assert.match(view, /## Objetivo/, 'el reporte incluye objetivo');
assert.match(view, /## Equipo/, 'el reporte incluye equipo');
assert.match(view, /## Steps/, 'el reporte incluye Steps y resultados');
assert.match(view, /## Timeline/, 'el reporte incluye Timeline');
assert.match(view, /\.slice\(-100\)/, 'la Timeline del reporte queda acotada a eventos recientes');
assert.match(view, /async function sendMissionReportToScratchpad\(mission\)/, 'Missions expone envío persistente a Notas');
assert.match(view, /import\('\.\.\/\.\.\/scratchpad\/scripts\/notas\.js\?v=v50-notebook-run-provenance'\)/, 'el reporte usa la misma instancia versionada de Scratchpad');
assert.match(view, /await scratchpad\.ensureScratchpadDoc\(\)/, 'el reporte carga SQLite antes de mutar Scratchpad');
assert.match(view, /scratchpad\.importarPaginaMarkdown\(markdown, \{ title:/, 'el reporte crea una nota nueva sin reemplazar la abierta');
assert.match(view, /await scratchpad\.guardarAhora\(\)/, 'el reporte fuerza persistencia antes de navegar');
assert.match(view, /setTab\('scratchpad'\)/, 'al finalizar abre Notas');
assert.match(view, /Enviar reporte a Notas/, 'cada misión expone el reporte en la UI');
assert.match(view, /slice\(0, 40\)/, 'la colección de plantillas está acotada');
assert.doesNotMatch(view, /<\$\{Status\}\] flex-1/);
assert.doesNotMatch(view, /text-aur tone=/);

for (const type of [
  'AURORA_CONTROL_MISSIONS_LIST',
  'AURORA_CONTROL_MISSION_CREATE',
  'AURORA_CONTROL_MISSION_UPDATE',
  'AURORA_CONTROL_MISSION_DELETE',
]) {
  assert.ok(api.includes(type) || background.includes(type), `missing ${type}`);
}
assert.match(background, /_auroraControlWriteAuthorization\(context\)/);
assert.match(background, /AuroraControlMissions\.create/);
assert.match(background, /AuroraControlMissions\.update/);
assert.match(background, /AuroraControlMissions\.remove/);

console.log('CONTROL_CENTER_MISSIONS_UI_OK');
