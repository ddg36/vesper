import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const scriptPath = new URL('../content-scripts/relay/endpoint-heartbeat-isolated.js', import.meta.url);
const manifestPath = new URL('../manifest.json', import.meta.url);
const source = fs.readFileSync(scriptPath, 'utf8');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

const sent = [];
const listeners = new Map();
const messageListeners = new Set();
const runtimeListeners = [];
const timeouts = new Map();
let nextTimeoutId = 1;
let mainDisponible = true;
const SNAPSHOT_FIJO = {
  adapter: 'test-provider', version: '1', provider: 'test.invalid',
  conversation: 'https://test.invalid/c/1', capabilities: {},
  context: { channelId: 'chan-x', surfaceInstanceId: 'surf-1', paneId: 'cloud:1', mode: 'embedded' },
  composerReady: null, generating: null, state: 'registered', passive: true,
};

const windowObj = {
  addEventListener(type, fn) {
    if (type === 'message') { messageListeners.add(fn); return; }
    listeners.set(`window:${type}`, fn);
  },
  removeEventListener(type, fn) {
    if (type === 'message') { messageListeners.delete(fn); return; }
    if (listeners.get(`window:${type}`) === fn) listeners.delete(`window:${type}`);
  },
  postMessage(data) {
    if (data?.type === 'VESPER_ENDPOINT_HEARTBEAT_IDENTITY_REQUEST' && mainDisponible) {
      windowObj.postMessage({
        type: 'VESPER_ENDPOINT_HEARTBEAT_IDENTITY_RESPONSE',
        requestId: data.requestId, ok: true, snapshot: SNAPSHOT_FIJO,
      });
      return;
    }
    for (const fn of [...messageListeners]) fn({ data, source: windowObj });
  },
};

const context = vm.createContext({
  console,
  chrome: {
    runtime: {
      sendMessage(message) { sent.push(message); return Promise.resolve({ ok: true }); },
      onMessage: { addListener(fn) { runtimeListeners.push(fn); } },
    },
  },
  document: {}, window: windowObj,
  setTimeout(fn, ms) { const id = nextTimeoutId++; timeouts.set(id, { fn, ms }); return id; },
  clearTimeout(id) { timeouts.delete(id); },
});
context.globalThis = context;
vm.runInContext(source, context, { filename: 'endpoint-heartbeat-isolated.js' });

const bootTimeout = [...timeouts.entries()].find(([, t]) => t.ms === 350);
assert.ok(bootTimeout, 'debe registrar el endpoint una vez al arrancar');
assert.equal(typeof listeners.get('window:pagehide'), 'function');
assert.equal(runtimeListeners.length, 1);
assert.doesNotMatch(source, /setInterval\(|visibilitychange/);
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

bootTimeout[1].fn();
await tick();
assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), {
  type: 'VESPER_ENDPOINT_HEARTBEAT', phase: 'boot', snapshot: SNAPSHOT_FIJO,
});
const afterBoot = sent.length;
await tick();
assert.equal(sent.length, afterBoot, 'idle must not generate periodic registration writes');

runtimeListeners[0]({ type: 'VESPER_ENDPOINT_HEARTBEAT_REQUEST' });
await tick();
assert.equal(sent.at(-1).phase, 'background_request');

mainDisponible = false;
const pending = context.__vesperEndpointHeartbeatV1.heartbeat('manual_test');
const identityTimeout = [...timeouts.entries()].find(([, t]) => t.ms === 1500);
assert.ok(identityTimeout);
identityTimeout[1].fn();
await pending;
await tick();
assert.equal(sent.at(-1).phase, 'manual_test');
assert.equal(sent.at(-1).snapshot, null);
mainDisponible = true;

listeners.get('window:pagehide')();
await tick();
assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1))), {
  type: 'VESPER_ENDPOINT_RELEASE', reason: 'pagehide', channelId: 'chan-x',
});

const heartbeatEntry = manifest.content_scripts.find(entry =>
  Array.isArray(entry.js) && entry.js.includes('content-scripts/relay/endpoint-heartbeat-isolated.js'));
assert.ok(heartbeatEntry);
assert.equal(heartbeatEntry.world, 'ISOLATED');
assert.equal(heartbeatEntry.all_frames, true);
assert.equal(heartbeatEntry.run_at, 'document_end');
console.log('VESPER_ENDPOINT_HEARTBEAT_OK');
