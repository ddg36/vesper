import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/control-orchestrator.js', 'utf8');
const storage = new Map();
const mission = {
  id: 'mission-race', name: 'Race', objective: '', status: 'active',
  participants: ['chatgpt::driver', 'deepseek::reviewer'],
};
let writeDelayMs = 0;
let tokenCounter = 0;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const ctx = vm.createContext({
  globalThis: null,
  console, Date, String, Number, Object, Array, Set, Math, Promise,
  setTimeout, clearTimeout,
  crypto: { randomUUID() { tokenCounter += 1; return `lease-token-${tokenCounter}`; } },
  chrome: { storage: { local: {
    async get(keys) {
      const out = {};
      for (const key of keys || []) if (storage.has(key)) out[key] = storage.get(key);
      return out;
    },
    async set(values) {
      if (writeDelayMs) await sleep(writeDelayMs);
      for (const [key, value] of Object.entries(values || {})) storage.set(key, value);
    },
  } } },
  AuroraControlMissions: { async load() { return [mission]; } },
});
ctx.globalThis = ctx;
vm.runInContext(source, ctx, { filename: 'control-orchestrator.js' });
const api = ctx.AuroraLyriaOrchestrator;

assert.equal(api.STORAGE_VERSION, 2);
assert.equal(typeof api.enqueueMutation, 'function');

writeDelayMs = 8;
const race = await Promise.allSettled([
  api.acquire('mission-race', 'chatgpt::driver'),
  api.acquire('mission-race', 'deepseek::reviewer'),
]);
writeDelayMs = 0;
assert.equal(race.filter(item => item.status === 'fulfilled').length, 1,
  'parallel acquire must have exactly one winner');
assert.equal(race.filter(item => item.status === 'rejected').length, 1,
  'parallel acquire must reject the second writer');
const winner = race.find(item => item.status === 'fulfilled').value;
assert.ok(winner.leaseToken);
assert.equal(winner.generation, 1);

const renewed = await api.acquire('mission-race', winner.writerKey, {
  expectedToken: winner.leaseToken,
  expectedGeneration: winner.generation,
});
assert.equal(renewed.leaseToken, winner.leaseToken, 'renew keeps fencing token');
assert.equal(renewed.generation, winner.generation, 'renew keeps generation');

await assert.rejects(
  () => api.release('mission-race', winner.writerKey, { expectedToken: 'stale-token' }),
  /writer_lease_stale/,
);
assert.equal((await api.status('mission-race')).active, true);

const other = winner.writerKey === 'chatgpt::driver' ? 'deepseek::reviewer' : 'chatgpt::driver';
const handed = await api.handoff('mission-race', winner.writerKey, other, {
  expectedToken: winner.leaseToken,
  expectedGeneration: winner.generation,
});
assert.notEqual(handed.leaseToken, winner.leaseToken, 'handoff rotates fencing token');
assert.equal(handed.generation, winner.generation + 1, 'handoff increments generation');

await assert.rejects(
  () => api.release('mission-race', other, {
    expectedToken: winner.leaseToken,
    expectedGeneration: winner.generation,
  }),
  /writer_lease_stale/,
);
const released = await api.release('mission-race', other, {
  expectedToken: handed.leaseToken,
  expectedGeneration: handed.generation,
});
assert.equal(released.released, true);

console.log('CONTROL_CENTER_ORCHESTRATOR_V2_OK');
