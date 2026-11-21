import assert from 'node:assert/strict';
import fs from 'node:fs';

const state = fs.readFileSync('ui/components/shared/agent-eye.js', 'utf8');
const view = fs.readFileSync('ui/components/agent-eye/index.js', 'utf8');
const backend = fs.readFileSync('src/tools/browser_task.py', 'utf8');
const navigator = fs.readFileSync('ui/modules/navigator/view/agente.js', 'utf8');

assert.match(state, /d\.tipo === 'task'/);
assert.match(state, /d\.tipo === 'done'/);
assert.match(state, /\/tools\/browser_task\/status/);
assert.match(view, /runControl\('pause'\)/);
assert.match(view, /runControl\('resume'\)/);
assert.match(view, /runControl\('abort'\)/);
assert.match(view, /tarea\.target_url/);
assert.match(backend, /data-aurora-agent-highlight/);
assert.match(backend, /browser_task_status/);
assert.match(backend, /INSERT INTO nav_sesiones/);
assert.match(backend, /INSERT INTO nav_log/);
assert.match(navigator, /\/tools\/browser_task\/run/);
assert.match(navigator, /agenteAcoplado/);
assert.doesNotMatch(navigator, /\/nav\/run/);

console.log('AGENT_EYE_CDP_OK');
