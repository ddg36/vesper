import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/debug-capture.js', 'utf8');

const debuggerCalls = { attach: [], sendCommand: [], detach: [] };
const eventListeners = [];
const detachListeners = [];
const removedListeners = [];
const fetchCalls = [];
const timers = new Map();
let nextTimerId = 1;

const ctx = vm.createContext({
  globalThis: null,
  console,
  Object, Array, Map, Set, String, JSON, Promise, Date,
  AURORA: 'http://fake-aurora',
  _hdrs: () => ({ 'Content-Type': 'application/json' }),
  async fetch(url, opts) {
    fetchCalls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, json: async () => ({ ok: true }) };
  },
  setTimeout(fn, ms) {
    const id = nextTimerId++;
    timers.set(id, fn);
    return id;
  },
  clearTimeout(id) {
    timers.delete(id);
  },
  chrome: {
    debugger: {
      async attach(target, version) { debuggerCalls.attach.push({ target, version }); },
      async sendCommand(target, method, params) { debuggerCalls.sendCommand.push({ target, method, params }); },
      async detach(target) { debuggerCalls.detach.push({ target }); },
      onEvent: { addListener: cb => eventListeners.push(cb) },
      onDetach: { addListener: cb => detachListeners.push(cb) },
    },
    tabs: {
      onRemoved: { addListener: cb => removedListeners.push(cb) },
    },
  },
});
ctx.globalThis = ctx;
vm.runInContext(source, ctx, { filename: 'debug-capture.js' });

const api = ctx.AuroraDebugCapture;
assert.ok(api, 'AuroraDebugCapture must be exported');

function fireTimers() {
  const pending = [...timers.entries()];
  timers.clear();
  for (const [, fn] of pending) fn();
}

// Los objetos que devuelven las funciones del vm pertenecen a otro realm
// (otro Object.prototype) — deepStrictEqual los rechaza aunque la forma sea
// idéntica. Normalizamos a objetos planos del realm de este archivo, mismo
// truco que ya usa test-vigilia-multipart-resume.mjs.
const plain = value => JSON.parse(JSON.stringify(value));

// attach(): primer llamado adjunta de verdad y prende Runtime/Network.
const first = await api.attach(111);
assert.deepEqual(plain(first), { ok: true, alreadyAttached: false });
assert.equal(debuggerCalls.attach.length, 1);
assert.deepEqual(plain(debuggerCalls.attach[0].target), { tabId: 111 });
assert.equal(debuggerCalls.attach[0].version, '1.3');
assert.deepEqual(
  debuggerCalls.sendCommand.map(c => c.method),
  ['Runtime.enable', 'Network.enable'],
);
assert.equal(api.isAttached(111), true);

// attach() de nuevo sobre la misma tab: idempotente, no re-adjunta.
const second = await api.attach(111);
assert.deepEqual(plain(second), { ok: true, alreadyAttached: true });
assert.equal(debuggerCalls.attach.length, 1, 'no debe volver a llamar chrome.debugger.attach');

// Un evento de consola de OTRA tab (no adjuntada) se ignora.
eventListeners[0]({ tabId: 222 }, 'Runtime.consoleAPICalled', {
  type: 'log', args: [{ value: 'ignorado' }], timestamp: 1,
});
fireTimers();
assert.equal(fetchCalls.length, 0, 'eventos de una tab no adjuntada no deben empujarse');

// Runtime.consoleAPICalled de la tab adjuntada se bufferea y se empuja tras el flush.
eventListeners[0]({ tabId: 111 }, 'Runtime.consoleAPICalled', {
  type: 'log', args: [{ value: 'hola' }, { description: 'mundo' }], timestamp: 42,
});
assert.equal(fetchCalls.length, 0, 'no debe empujar antes del flush programado');
fireTimers();
assert.equal(fetchCalls.length, 1);
assert.equal(fetchCalls[0].url, 'http://fake-aurora/vigilia/debug/console/append');
assert.deepEqual(fetchCalls[0].body, {
  tabId: 111, entries: [{ type: 'log', text: 'hola mundo', timestamp: 42 }],
});

// Runtime.exceptionThrown también va al buffer de consola.
fetchCalls.length = 0;
eventListeners[0]({ tabId: 111 }, 'Runtime.exceptionThrown', {
  exceptionDetails: { text: 'boom', exception: { description: 'Error: boom' } },
});
fireTimers();
assert.equal(fetchCalls[0].body.entries[0].type, 'exception');
assert.equal(fetchCalls[0].body.entries[0].text, 'Error: boom');

// Ciclo completo de red: requestWillBeSent -> responseReceived -> loadingFinished
// se colapsa en UNA sola entrada con method/url/status.
fetchCalls.length = 0;
eventListeners[0]({ tabId: 111 }, 'Network.requestWillBeSent', {
  requestId: 'req-1', request: { method: 'GET', url: 'https://example.com/api' },
});
eventListeners[0]({ tabId: 111 }, 'Network.responseReceived', {
  requestId: 'req-1', response: { status: 204 },
});
eventListeners[0]({ tabId: 111 }, 'Network.loadingFinished', { requestId: 'req-1' });
fireTimers();
const netCall = fetchCalls.find(c => c.url.endsWith('/network/append'));
assert.ok(netCall, 'network append debe dispararse');
assert.deepEqual(netCall.body.entries, [
  { method: 'GET', url: 'https://example.com/api', status: 204, failed: false, timestamp: netCall.body.entries[0].timestamp },
]);

// loadingFailed también entrega la entrada, marcada failed:true, sin status.
fetchCalls.length = 0;
eventListeners[0]({ tabId: 111 }, 'Network.requestWillBeSent', {
  requestId: 'req-2', request: { method: 'POST', url: 'https://example.com/fail' },
});
eventListeners[0]({ tabId: 111 }, 'Network.loadingFailed', { requestId: 'req-2' });
fireTimers();
const failCall = fetchCalls.find(c => c.url.endsWith('/network/append'));
assert.equal(failCall.body.entries[0].failed, true);
assert.equal(failCall.body.entries[0].status, null);

// FLUSH_MAX: 40+ entradas en una tanda deben disparar el flush sin esperar el timer.
fetchCalls.length = 0;
for (let i = 0; i < 41; i++) {
  eventListeners[0]({ tabId: 111 }, 'Runtime.consoleAPICalled', {
    type: 'log', args: [{ value: `n${i}` }], timestamp: i,
  });
}
assert.ok(fetchCalls.length >= 1, 'debe vaciar antes de llegar al timer cuando se pasa FLUSH_MAX');

// detach(): corta el flujo y limpia el estado.
await api.detach(111);
assert.equal(debuggerCalls.detach.length, 1);
assert.deepEqual(plain(debuggerCalls.detach[0].target), { tabId: 111 });
assert.equal(api.isAttached(111), false);

// detach() sobre una tab no adjuntada no llama chrome.debugger.detach de nuevo.
await api.detach(111);
assert.equal(debuggerCalls.detach.length, 1);

// chrome.debugger.onDetach externo (ej. el usuario abrió DevTools real)
// también debe reflejarse en isAttached.
await api.attach(333);
assert.equal(api.isAttached(333), true);
detachListeners[0]({ tabId: 333 });
assert.equal(api.isAttached(333), false);

// chrome.tabs.onRemoved limpia el estado de la tab cerrada.
await api.attach(444);
assert.equal(api.isAttached(444), true);
removedListeners[0](444);
assert.equal(api.isAttached(444), false);

// attach() que falla (por ejemplo, otro debugger ya adjuntado) no queda
// marcado como attached y propaga el error.
ctx.chrome.debugger.attach = async () => { throw new Error('Another debugger is already attached'); };
const failedAttach = await api.attach(555);
assert.equal(failedAttach.ok, false);
assert.match(failedAttach.error, /already attached/);
assert.equal(api.isAttached(555), false);

console.log('DEBUG_CAPTURE_OK');
