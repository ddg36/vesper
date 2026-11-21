import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync(new URL('../../../ui/modules/aurora/view/aurora.js', import.meta.url), 'utf8');
assert.match(view, /function MissionTimeline/);
assert.match(view, /Mission Timeline/);
assert.match(view, /Registro persistente de acciones reales de la misión/);
assert.match(view, /mission\.timeline/);
assert.match(view, /timelineClock/);
assert.match(view, /writer\.handoff/);
assert.match(view, /step\.result/);
assert.match(view, /<\$\{MissionTimeline\}/);
console.log('CONTROL_CENTER_MISSION_TIMELINE_UI_OK');
