import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/control-missions.js', 'utf8');
const storage = new Map();
let uuidCounter = 0;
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
  crypto: { randomUUID() { uuidCounter += 1; return `mission-test-${uuidCounter}`; } },
});
ctx.globalThis = ctx;
vm.runInContext(source, ctx, { filename: 'control-missions.js' });
const api = ctx.AuroraControlMissions;

assert.deepEqual(JSON.parse(JSON.stringify(await api.load())), []);

const created = await api.create({
  name: 'Aurora Mission Control',
  objective: 'Coordinar investigación y revisión.',
  participants: ['chatgpt::alpha', 'deepseek::beta', 'chatgpt::alpha'],
});
assert.equal(created.id, 'mission-test-1');
assert.equal(created.status, 'active');
assert.deepEqual(JSON.parse(JSON.stringify(created.participants)), ['chatgpt::alpha', 'deepseek::beta']);

let missions = await api.load();
assert.equal(missions.length, 1);
assert.equal(missions[0].name, 'Aurora Mission Control');

const updated = await api.update(created.id, {
  status: 'paused',
  participants: ['deepseek::beta'],
});
assert.equal(updated.status, 'paused');
assert.deepEqual(JSON.parse(JSON.stringify(updated.participants)), ['deepseek::beta']);
assert.equal(updated.createdAt, created.createdAt);
assert.ok(updated.updatedAt >= created.updatedAt);

await api.update(created.id, { status: 'invalid-status' });
missions = await api.load();
assert.equal(missions[0].status, 'active', 'invalid status normalizes safely to active');

assert.equal(await api.remove(created.id), true);
assert.deepEqual(JSON.parse(JSON.stringify(await api.load())), []);
assert.equal(await api.remove(created.id), false);

await assert.rejects(() => api.create({ name: '   ' }), /necesita un nombre/);
await assert.rejects(() => api.update('missing', { status: 'done' }), /mission_not_found/);

console.log('CONTROL_CENTER_MISSIONS_OK');
