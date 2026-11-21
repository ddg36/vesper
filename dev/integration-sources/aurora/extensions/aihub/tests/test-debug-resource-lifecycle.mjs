import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const listeners = {};
const timers = new Map();
const posts = [];
let timerId = 0, attaches = 0;
const source = fs.readFileSync(new URL('../background/debug-capture.js', import.meta.url), 'utf8');
const sandbox = {
  AURORA: 'http://fixture', _hdrs: () => ({}), AbortController,
  setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms }); return id; },
  clearTimeout(id) { timers.delete(id); },
  fetch: async (url, options) => { posts.push({ url, ...JSON.parse(options.body) }); return {}; },
  chrome: {
    debugger: {
      onEvent: { addListener(fn) { listeners.event = fn; } },
      onDetach: { addListener(fn) { listeners.detach = fn; } },
      attach: async () => { attaches++; }, detach: async () => {}, sendCommand: async () => ({}),
    },
    tabs: { onRemoved: { addListener(fn) { listeners.removed = fn; } } },
  },
};
vm.createContext(sandbox);
vm.runInContext(source.replace('  globalThis.AuroraDebugCapture =', `
  globalThis.resourceCounts = () => ({ network: inFlightNetwork.size, pending: pending.size,
    attached: attached.size, sending: sending.size, attaching: attaching.size,
    queued: [...pending.values()].reduce((n, q) => n + q.console.length + q.network.length, 0) });
  globalThis.AuroraDebugCapture =`), sandbox);
const settle = async () => { for (let i = 0; i < 15; i++) await Promise.resolve(); };
const flush = async () => {
  for (const [id, timer] of [...timers]) {
    if (timer.ms !== 400) continue;
    timers.delete(id);
    timer.fn();
  }
  await settle();
};
await Promise.all(Array.from({ length: 50 }, () => sandbox.AuroraDebugCapture.attach(1)));
assert.equal(attaches, 1, 'concurrent calls must share debugger attachment');
await sandbox.AuroraDebugCapture.attach(2);
for (const tabId of [1, 2]) {
  listeners.event({ tabId }, 'Network.requestWillBeSent', {
    requestId: 'same', request: { method: 'GET', url: `https://tab-${tabId}.test` },
  });
}
for (const tabId of [1, 2]) listeners.event({ tabId }, 'Network.loadingFinished', { requestId: 'same' });
await flush();
for (const tabId of [1, 2]) {
  assert(posts.some(post => post.tabId === tabId && post.entries?.some(entry => entry.url === `https://tab-${tabId}.test`)));
}
for (let index = 0; index < 10000; index++) {
  listeners.event({ tabId: 1 }, 'Network.requestWillBeSent', {
    requestId: String(index), request: { url: 'x'.repeat(10000), method: 'GET' },
  });
  listeners.event({ tabId: 1 }, 'Runtime.consoleAPICalled', { args: [{ value: 'x'.repeat(10000) }] });
}
const peak = sandbox.resourceCounts();
assert(peak.network <= 2048);
assert(peak.queued <= 200);
assert(peak.sending <= 2);
listeners.removed(1);
listeners.detach({ tabId: 2 });
await settle();
assert.deepEqual(JSON.parse(JSON.stringify(sandbox.resourceCounts())), {
  network: 0, pending: 0, attached: 0, sending: 0, attaching: 0, queued: 0,
});
assert.equal(timers.size, 0, 'release clears both network and flush timers');
assert(posts.filter(post => post.url.endsWith('/release')).length >= 2);
assert(posts.flatMap(post => post.entries || []).every(entry => (entry.text || '').length <= 2048));
console.log(JSON.stringify({ ok: true, iterations: 10000, peak, retainedAfterRelease: sandbox.resourceCounts(), timers: timers.size }));
