import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/control-orchestrator.js', 'utf8');
const storage = new Map();
let missionStatus = 'active';
const mission = {
  id: 'mission-alpha',
  name: 'Alpha',
  objective: 'Coordinate writers',
  status: missionStatus,
  participants: ['chatgpt::driver', 'deepseek::researcher'],
};

const ctx = vm.createContext({
  globalThis: null,
  console, Date, String, Number, Object, Array, Set, Math,
  chrome: {
    storage: {
      local: {
        async get(keys) {
          const out = {};
          for (const key of keys || []) if (storage.has(key)) out[key] = storage.get(key);
          return out;
        },
        async set(values) {
          for (const [key, value] of Object.entries(values || {})) storage.set(key, value);
        },
      },
    },
  },
  VesperControlMissions: {
    async load() { return [{ ...mission, status: missionStatus }]; },
  },
});
ctx.globalThis = ctx;
vm.runInContext(source, ctx, { filename: 'control-orchestrator.js' });
const api = ctx.VesperLyriaOrchestrator;

assert.equal(api.DEFAULT_LEASE_MS, 120000);
assert.equal(api.clampLeaseMs(1), api.MIN_LEASE_MS);
assert.equal(api.clampLeaseMs(999999999), api.MAX_LEASE_MS);

let status = await api.status('mission-alpha');
assert.equal(status.active, false);
assert.equal(status.writerKey, null);

const first = await api.acquire('mission-alpha', 'chatgpt::driver');
assert.equal(first.writerKey, 'chatgpt::driver');
assert.equal(first.active, true);
assert.equal(first.renewed, false);

status = await api.status('mission-alpha');
assert.equal(status.active, true);
assert.equal(status.writerKey, 'chatgpt::driver');
assert.ok(status.remainingMs > 0);

const renewed = await api.acquire('mission-alpha', 'chatgpt::driver', { ttlMs: 30000 });
assert.equal(renewed.writerKey, 'chatgpt::driver');
assert.equal(renewed.renewed, true);
assert.equal(renewed.acquiredAt, first.acquiredAt);

await assert.rejects(
  () => api.acquire('mission-alpha', 'deepseek::researcher'),
  /writer_lease_held/,
);
await assert.rejects(
  () => api.acquire('mission-alpha', 'outsider::x'),
  /participant_not_in_mission/,
);

const handed = await api.handoff(
  'mission-alpha',
  'chatgpt::driver',
  'deepseek::researcher',
  { ttlMs: 45000 },
);
assert.equal(handed.writerKey, 'deepseek::researcher');
assert.equal(handed.fromKey, 'chatgpt::driver');

await assert.rejects(
  () => api.release('mission-alpha', 'chatgpt::driver'),
  /writer_lease_owned_by_other_participant/,
);
const released = await api.release('mission-alpha', 'deepseek::researcher');
assert.equal(released.released, true);
assert.equal((await api.status('mission-alpha')).active, false);
assert.equal((await api.release('mission-alpha')).released, false);

missionStatus = 'paused';
await assert.rejects(
  () => api.acquire('mission-alpha', 'chatgpt::driver'),
  /mission_not_active/,
);
missionStatus = 'active';

const now = Date.now();
const expired = api.normalizeLease({
  missionId: 'mission-alpha', writerKey: 'chatgpt::driver',
  acquiredAt: now - 20000, expiresAt: now - 1, updatedAt: now - 1,
}, now);
assert.equal(expired.active, false);

await api.acquire('mission-alpha', 'chatgpt::driver');
assert.equal(await api.clearMission('mission-alpha'), true);
assert.equal((await api.status('mission-alpha')).active, false);
assert.equal(await api.clearMission('mission-alpha'), false);

console.log('CONTROL_CENTER_ORCHESTRATOR_OK');
