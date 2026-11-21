import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/control-missions.js', 'utf8');
const storage = new Map();
let uuidCounter = 0;
const ctx = vm.createContext({
  globalThis: null,
  console, Date, String, Number, Object, Array, Set, Math, Promise,
  crypto: { randomUUID() { uuidCounter += 1; return `uuid-${uuidCounter}`; } },
  chrome: { storage: { local: {
    async get(keys) { const out = {}; for (const key of keys || []) if (storage.has(key)) out[key] = storage.get(key); return out; },
    async set(values) { for (const [key, value] of Object.entries(values || {})) storage.set(key, value); },
  } } },
});
ctx.globalThis = ctx;
vm.runInContext(source, ctx, { filename: 'control-missions.js' });
const api = ctx.AuroraControlMissions;

const mission = await api.create({
  name: 'Steps', participants: ['chatgpt::driver', 'deepseek::reviewer'],
});
assert.deepEqual(JSON.parse(JSON.stringify(mission.steps)), []);

const added = await api.addStep(mission.id, {
  instruction: 'Implementar el cambio base',
  assigneeKey: 'chatgpt::driver',
});
assert.equal(added.status, 'assigned');
assert.equal(added.assigneeKey, 'chatgpt::driver');
assert.ok(added.id);

let loaded = (await api.load())[0];
assert.equal(loaded.steps.length, 1);
assert.equal(loaded.steps[0].instruction, 'Implementar el cambio base');

const working = await api.updateStep(mission.id, added.id, { status: 'working' });
assert.equal(working.status, 'working');
const done = await api.updateStep(mission.id, added.id, {
  status: 'done', result: 'Implementación terminada y probada.',
});
assert.equal(done.status, 'done');
assert.equal(done.result, 'Implementación terminada y probada.');

await assert.rejects(
  () => api.updateStep(mission.id, added.id, { assigneeKey: 'outsider::x' }),
  /step_assignee_not_in_mission/,
);

const todo = await api.addStep(mission.id, { instruction: 'Revisar resultado' });
assert.equal(todo.status, 'todo');
assert.equal(todo.assigneeKey, '');
assert.equal(await api.removeStep(mission.id, todo.id), true);
assert.equal(await api.removeStep(mission.id, todo.id), false);

loaded = (await api.load())[0];
assert.equal(loaded.steps.length, 1);

const legacy = api.normalizeMission({
  id: 'legacy', name: 'Legacy', status: 'active', participants: [], createdAt: 1, updatedAt: 1,
});
assert.deepEqual(JSON.parse(JSON.stringify(legacy.steps)), [], 'legacy missions gain empty steps');

console.log('CONTROL_CENTER_MISSION_STEPS_OK');
