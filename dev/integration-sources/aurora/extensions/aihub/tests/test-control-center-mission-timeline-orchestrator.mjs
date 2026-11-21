import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const missionsSource = fs.readFileSync(new URL('../background/control-missions.js', import.meta.url), 'utf8');
const orchestratorSource = fs.readFileSync(new URL('../background/control-orchestrator.js', import.meta.url), 'utf8');
const storage = new Map();
let uuid = 0;
let now = 1000000;
class FakeDate extends Date {
  static now() { now += 10; return now; }
}
const ctx = {
  console,
  Date: FakeDate,
  Math,
  crypto: { randomUUID() { uuid += 1; return `uuid-${uuid}`; } },
  chrome: { storage: { local: {
    async get(keys) { const out = {}; for (const key of keys || []) if (storage.has(key)) out[key] = storage.get(key); return out; },
    async set(values) { for (const [key, value] of Object.entries(values || {})) storage.set(key, value); },
  } } },
};
vm.createContext(ctx);
vm.runInContext(missionsSource, ctx);
vm.runInContext(orchestratorSource, ctx);
const missions = ctx.AuroraControlMissions;
const lyria = ctx.AuroraLyriaOrchestrator;
const reviewer = 'gemini::reviewer';
const driver = 'chatgpt::driver';
const mission = await missions.create({ name: 'Timeline integration', participants: [reviewer, driver] });
const step = await missions.addStep(mission.id, { instruction: 'Execute integration path.' });
const reviewerLease = await lyria.acquire(mission.id, reviewer, { ttlMs: 120000 });
const driverLease = await lyria.handoff(mission.id, reviewer, driver, {
  ttlMs: 120000,
  expectedToken: reviewerLease.leaseToken,
  expectedGeneration: reviewerLease.generation,
});
await missions.updateStep(mission.id, step.id, { assigneeKey: driver, status: 'working' });
await missions.updateStep(mission.id, step.id, { status: 'done', result: 'Integrated path complete.' });
await lyria.handoff(mission.id, driver, reviewer, {
  ttlMs: 120000,
  expectedToken: driverLease.leaseToken,
  expectedGeneration: driverLease.generation,
});

const loaded = (await missions.load()).find(item => item.id === mission.id);
const relevant = loaded.timeline.filter(event => [
  'writer.acquired', 'writer.handoff', 'step.status', 'step.result',
].includes(event.type));
assert.deepEqual([...relevant].map(event => event.type), [
  'writer.acquired', 'writer.handoff', 'step.status', 'step.status', 'step.result', 'writer.handoff',
]);
assert.equal(relevant[0].toKey, reviewer);
assert.equal(relevant[1].fromKey, reviewer);
assert.equal(relevant[1].toKey, driver);
assert.equal(relevant[2].fromStatus, 'todo');
assert.equal(relevant[2].toStatus, 'working');
assert.equal(relevant[3].fromStatus, 'working');
assert.equal(relevant[3].toStatus, 'done');
assert.equal(relevant[4].detail, 'Integrated path complete.');
assert.equal(relevant[5].fromKey, driver);
assert.equal(relevant[5].toKey, reviewer);
for (let i = 1; i < loaded.timeline.length; i += 1) {
  assert.ok(loaded.timeline[i].ts >= loaded.timeline[i - 1].ts, 'timeline must be chronological');
}
console.log('CONTROL_CENTER_MISSION_TIMELINE_ORCHESTRATOR_OK');
