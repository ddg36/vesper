import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../background/control-missions.js', import.meta.url), 'utf8');
const storage = new Map();
let id = 0;
const ctx = {
  console,
  Date,
  Math,
  crypto: { randomUUID() { id += 1; return `id-${id}`; } },
  chrome: { storage: { local: {
    async get(keys) { const out = {}; for (const key of keys || []) if (storage.has(key)) out[key] = storage.get(key); return out; },
    async set(values) { for (const [key, value] of Object.entries(values || {})) storage.set(key, value); },
  } } },
};
vm.createContext(ctx);
vm.runInContext(source, ctx);
const api = ctx.VesperControlMissions;

const mission = await api.create({ name: 'Timeline', objective: 'Trace real events', participants: ['chatgpt::driver'] });
assert.equal(mission.timeline.length, 1);
assert.equal(mission.timeline[0].type, 'mission.created');

const step = await api.addStep(mission.id, { instruction: 'Do the work' });
await api.updateStep(mission.id, step.id, { assigneeKey: 'chatgpt::driver', status: 'working' });
await api.updateStep(mission.id, step.id, { status: 'done', result: 'All checks passed.' });
await api.recordEvent(mission.id, 'writer.acquired', { actorKey: 'chatgpt::driver', summary: 'Writer adquirido' });
await api.recordEvent(mission.id, 'writer.released', { actorKey: 'chatgpt::driver', summary: 'Writer liberado' });

const loaded = (await api.load()).find(item => item.id === mission.id);
const types = loaded.timeline.map(event => event.type);
for (const expected of ['mission.created','step.created','step.assignee','step.status','step.result','writer.acquired','writer.released']) {
  assert.ok(types.includes(expected), `missing ${expected}`);
}
assert.equal(loaded.timeline.find(event => event.type === 'step.result').detail, 'All checks passed.');
assert.ok(loaded.timeline.every(event => event.id && event.ts && event.summary));

const legacy = api.normalizeMission({ id: 'legacy', name: 'Legacy', status: 'active', participants: [], createdAt: 1, updatedAt: 1 });
assert.deepEqual(JSON.parse(JSON.stringify(legacy.timeline)), []);
await assert.rejects(() => api.recordEvent(mission.id, 'not.real', {}), /invalid_timeline_event_type/);
console.log('CONTROL_CENTER_MISSION_TIMELINE_OK');
