import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');
const api = fs.readFileSync('ui/modules/aurora/scripts/orchestrator.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

assert.match(view, /Lyria Orchestrator/);
assert.match(view, /WRITER ACTIVE/);
assert.match(view, /Sin writer/);
assert.match(view, />Renovar<\/\$\{Button\}>|>Renovar<\/\$\{Button\}/);
assert.match(view, />Liberar<\/\$\{Button\}>|>Liberar<\/\$\{Button\}/);
assert.match(view, /Tomar · \$\{participant\.label\}/);
assert.match(view, /Transferir → \$\{participant\.label\}/);
assert.match(view, /mission\.status !== 'active'/);
assert.match(view, /assigned\.has\(participant\.key\)/);
assert.match(view, /reloadOrchestrator/);
assert.match(view, /remainingSeconds/);

for (const type of [
  'AURORA_LYRIA_STATUS',
  'AURORA_LYRIA_ACQUIRE_WRITER',
  'AURORA_LYRIA_RELEASE_WRITER',
  'AURORA_LYRIA_HANDOFF_WRITER',
]) {
  assert.ok(api.includes(type) || background.includes(type), `missing ${type}`);
}
assert.match(background, /AuroraLyriaOrchestrator\.clearMission\(msg\.id\)/);
assert.match(background, /lease\.active[\s\S]*mission\.participants[\s\S]*lease\.writerKey[\s\S]*clearMission\(mission\.id\)/,
  'Removing the active writer from mission participants must invalidate its lease');
assert.match(background, /participant_not_in_mission|AuroraLyriaOrchestrator\.acquire/);
assert.match(background, /_auroraControlWriteAuthorization\(context\)/);

console.log('CONTROL_CENTER_ORCHESTRATOR_UI_OK');
