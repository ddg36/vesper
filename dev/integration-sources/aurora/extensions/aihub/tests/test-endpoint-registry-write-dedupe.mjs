import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const writes = [];
const updatedListeners = [];
const removedListeners = [];
const stored = { version: 1, endpoints: [], tabProtection: [] };
const chrome = {
  tabs: {
    async get(id) { return { id, windowId: 9, title: 'Provider', discarded: false, frozen: false, autoDiscardable: true }; },
    async update() { return {}; },
    onUpdated: { addListener(fn) { updatedListeners.push(fn); } },
    onRemoved: { addListener(fn) { removedListeners.push(fn); } },
  },
};
const fetch = async (url, init = {}) => {
  if (String(url).endsWith('/vigilia/registro/leer')) {
    return { ok: true, async json() { return { registro: stored }; } };
  }
  if (String(url).endsWith('/vigilia/registro/guardar')) {
    writes.push(JSON.parse(init.body));
    return { ok: true, async json() { return {}; } };
  }
  throw new Error(`unexpected fetch ${url}`);
};
const context = vm.createContext({ globalThis: null, chrome, fetch, URL, Date, Map, Set, Promise, JSON, Object, Array, String, Number, Boolean, console });
context.globalThis = context;
context.AURORA = 'http://localhost:7779';
context._hdrs = () => ({ 'Content-Type': 'application/json' });
vm.runInContext(fs.readFileSync('extensions/aihub/background/endpoint-registry.js', 'utf8'), context, { filename: 'endpoint-registry.js' });

await context.AuroraEndpointRegistry.list();
assert.equal(writes.length, 0, 'listing an unchanged registry must not write it back');

updatedListeners[0](99, { status: 'complete' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(writes.length, 0, 'updates for unrelated tabs must not rewrite the registry');

const sender = { tab: { id: 1 }, frameId: 0 };
const snapshot = {
  adapter: 'chatgpt', version: 1, conversation: 'https://chatgpt.com/c/x', capabilities: {},
  context: { surface: 'tab', mode: 'top-level' }, composerReady: null, state: 'registered',
};
await context.AuroraEndpointRegistry.heartbeat(sender, snapshot, 'boot');
assert.equal(writes.length, 1, 'a real endpoint registration must persist once');
await context.AuroraEndpointRegistry.heartbeat(sender, snapshot, 'background_request');
assert.equal(writes.length, 1, 'a duplicate identity ping must not create another backend write');

updatedListeners[0](1, { status: 'complete' });
await new Promise(resolve => setTimeout(resolve, 0));
assert.equal(writes.length, 1, 'status noise without state change must not persist again');

await context.AuroraEndpointRegistry.release({ tab: { id: 44 }, frameId: 0 }, 'pagehide');
assert.equal(writes.length, 1, 'releasing an unknown endpoint must not persist');

await context.AuroraEndpointRegistry.release(sender, 'pagehide');
assert.equal(writes.length, 2, 'releasing the registered endpoint persists exactly once');

console.log('ENDPOINT_REGISTRY_WRITE_DEDUPE_OK');
