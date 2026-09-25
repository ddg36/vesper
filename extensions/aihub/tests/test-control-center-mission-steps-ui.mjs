import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const api = fs.readFileSync('ui/modules/aurora/scripts/missions.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

for (const fn of ['agregarPasoMision', 'actualizarPasoMision', 'eliminarPasoMision']) {
  assert.match(api, new RegExp(`export async function ${fn}`));
}
for (const type of ['VESPER_CONTROL_MISSION_STEP_ADD', 'VESPER_CONTROL_MISSION_STEP_UPDATE', 'VESPER_CONTROL_MISSION_STEP_DELETE']) {
  assert.ok(api.includes(type), `missions UI API missing ${type}`);
  assert.ok(background.includes(type), `background missing ${type}`);
}
assert.match(view, /Mission Steps/);
assert.match(view, /Nueva instrucción/);
assert.match(view, /Agregar step/);
assert.match(view, /Agregar varios/, 'Mission Steps ofrece creación por lote');
assert.match(view, /remainingStepCapacity = Math\.max\(0, 200 - steps\.length\)/, 'el lote respeta MAX_STEPS=200');
assert.match(view, /bulkText\.split\(\/\\r\?\\n\//, 'el lote procesa una instrucción por línea');
assert.match(view, /replace\(\/\^\[-\*\+\]\\s\+\\\[\[ xX\]\\]\\s\+\//, 'el parser acepta checklists Markdown');
assert.match(view, /replace\(\/\^\\d\+\[\.\)\]\\s\+\//, 'el parser acepta listas numeradas');
assert.match(view, /async function addBulk\(\)/, 'el editor tiene una ruta estable para crear el lote');
assert.match(view, /for \(const item of bulkInstructions\)[\s\S]{0,260}agregarPasoMision\(mission\.id, \{ instruction: item, assigneeKey \}\)/, 'el lote reutiliza la API normal de Steps y el assignee elegido');
assert.match(view, /setBulkText\(''\)[\s\S]{0,180}await reload\(\)/, 'el lote recarga una sola vez al terminar');
assert.match(view, /step\.status/);
assert.match(view, /step\.assigneeKey/);
assert.match(view, /step\.result/);
assert.match(view, /todo/);
assert.match(view, /assigned/);
assert.match(view, /working/);
assert.match(view, /done/);
assert.match(view, /failed/);
assert.match(view, /async function retryStep\(step\)/, 'un Step failed puede prepararse para reintento');
assert.match(view, /status: step\.assigneeKey \? 'assigned' : 'todo',[\s\S]{0,80}result: ''/, 'reintentar conserva assignee y limpia el error');
assert.match(view, /Reintentar fallidos/, 'Mission Steps ofrece reset de todos los fallidos');
assert.match(view, /async function moveStep\(index, offset\)/, 'Mission Steps puede reordenar Steps persistidos');
assert.match(view, /const nextSteps = \[\.\.\.steps\]/, 'el reordenamiento parte del orden persistido actual');
assert.match(view, /\[nextSteps\[index\], nextSteps\[nextIndex\]\] = \[nextSteps\[nextIndex\], nextSteps\[index\]\]/, 'Subir/Bajar intercambia dos Steps sin recrearlos');
assert.match(view, /actualizarMision\(mission\.id, \{ steps: nextSteps \}\)/, 'el nuevo orden se persiste usando patch.steps');
assert.match(view, />Subir<\/\$\{Button\}>/, 'cada Step expone Subir');
assert.match(view, />Bajar<\/\$\{Button\}>/, 'cada Step expone Bajar');
assert.match(view, /index === 0/, 'el primer Step no puede subir');
assert.match(view, /index === steps\.length - 1/, 'el último Step no puede bajar');
assert.match(view, /editingInstructionId/, 'Mission Steps mantiene un único editor de instrucción activo');
assert.match(view, /instructionDrafts/, 'la edición usa borrador local antes de persistir');
assert.match(view, /function beginInstructionEdit\(step\)/, 'cada Step puede entrar en modo edición');
assert.match(view, /async function saveInstruction\(step\)/, 'la instrucción se guarda de forma explícita');
assert.match(view, /actualizarPasoMision\(mission\.id, step\.id, \{ instruction: value \}\)/, 'editar preserva el Step y sólo parchea instruction');
assert.match(view, />Editar<\/\$\{Button\}>/, 'cada Step no activo expone Editar');
assert.match(view, /Guardar instrucción/, 'el editor inline expone Guardar');
assert.match(view, />Cancelar<\/\$\{Button\}>/, 'el editor inline puede descartarse sin persistir');
assert.match(view, /event\.key === 'Escape'\) cancelInstructionEdit\(step\)/, 'Escape cancela el borrador');
assert.match(view, /step\.status === 'working'/, 'no se cambia la instrucción de un Step que está ejecutándose');
assert.match(view, /async function retryFailedSteps\(\)/, 'existe la acción batch de reintento');
assert.match(view, /for \(const step of failed\)[\s\S]{0,260}actualizarPasoMision\(mission\.id, step\.id/, 'el batch reutiliza updateStep persistente');
assert.match(view, /step\.status === 'failed'[\s\S]{0,420}retryStep\(step\)/, 'cada Step fallido muestra su acción Reintentar');
assert.match(view, /const \[stepQuery, setStepQuery\] = useState\(''\)/, 'Mission Steps mantiene búsqueda local');
assert.match(view, /const \[stepStatusFilter, setStepStatusFilter\] = useState\('all'\)/, 'Mission Steps filtra por estado');
assert.match(view, /const \[hideDoneSteps, setHideDoneSteps\] = useState\(false\)/, 'Mission Steps puede ocultar completados');
assert.match(view, /\.map\(\(step, index\) => \(\{ step, index \}\)\)/, 'el filtro conserva el índice real persistido');
assert.match(view, /visibleStepEntries[\s\S]{0,720}includes\(normalizedStepQuery\)/, 'la búsqueda cubre metadata estable del Step');
assert.match(view, /participantMap\.get\(step\.assigneeKey\)\?\.label/, 'la búsqueda incluye al responsable visible');
assert.match(view, /Buscar Steps por instrucción, resultado o responsable/, 'la UI expone búsqueda de Steps');
assert.match(view, /Todos los estados/, 'la UI expone filtro de estado');
assert.match(view, /Ocultar completados/, 'la UI puede reducir ruido de Steps done');
assert.match(view, /if \(next === 'done'\) setHideDoneSteps\(false\)/, 'filtrar done evita una combinación contradictoria');
assert.match(view, /visibleStepEntries\.length\}\/\$\{steps\.length\} visibles/, 'la UI muestra resultados frente al total');
assert.match(view, /visibleStepEntries\.map\(\(\{ step, index \}\) =>/, 'la lista filtrada sigue entregando el índice original a Subir/Bajar');
assert.match(view, /Sin Steps para estos filtros/, 'un filtro sin coincidencias tiene estado vacío propio');

console.log('CONTROL_CENTER_MISSION_STEPS_UI_OK');
