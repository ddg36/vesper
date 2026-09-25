import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');

assert.match(view, /selectedGridMission\.name/);
assert.match(view, /selectedGridProgress/);
assert.match(view, /Siguiente acción/);
assert.match(view, /Último resultado/);
assert.match(view, /selectedGridWriterLabel/);
assert.match(view, /Un clic = un ciclo automático de Lyria/);
assert.match(view, /missionAction\('run-next', selectedGridMission\)/);
assert.match(view, /await ejecutarSiguienteStep\(mission\.id\)/);
assert.match(view, /run_next_step:\s*\{/);
assert.match(view, /mission_step_not_available/);
assert.match(view, /const result = await ejecutarSiguienteStep\(id\)/);
assert.match(view, /await Promise\.all\(\[loadLive\(\), loadMissions\(\), loadOrchestrator\(\)\]\)/);

console.log('CONTROL_CENTER_GRID_OPERATIONAL_2_OK');
