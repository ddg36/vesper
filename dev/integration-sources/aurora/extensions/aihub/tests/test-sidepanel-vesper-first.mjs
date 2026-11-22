// Regression: the side panel must use Vesper by default and never require Aurora :7779.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const load = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const html = load('sidepanel.html');
const source = load('sidepanel.js');
assert.match(html, /src="scratchpad-embed\/index\.html"/);
assert.doesNotMatch(html, /src="http:\/\/localhost:7779/);
assert.doesNotMatch(html, /python3 -m uvicorn/);

const els = new Map();
for (const name of ['frame', 'offline', 'retry-btn', 'vesper-mode', 'aurora-mode',
  'reload-ext-btn', 'open-popup-btn', 'downloads-toggle-btn', 'back-to-vesper']) {
  els.set(name, {
    hidden: name === 'offline', src: name === 'frame' ? 'chrome-extension://test/scratchpad-embed/index.html' : '',
    events: {}, attrs: {}, disabled: false,
    addEventListener(type, callback) { this.events[type] = callback; },
    setAttribute(name, value) { this.attrs[name] = value; },
    click() { return this.events.click?.(); },
  });
}
const scripts = [];
const legacy = [];
const requests = [];
let auroraOnline = false;
const chrome = {
  runtime: {
    getURL: file => 'chrome-extension://test/' + file,
    sendMessage: async () => ({ ok: true }),
    reload() {},
  },
  action: { openPopup: async () => {} },
  tabs: { create: async () => ({}) },
};
const document = {
  getElementById: id => els.get(id),
  createElement: () => ({ onload: null, onerror: null, src: '' }),
  head: { appendChild(script) { scripts.push(script.src); queueMicrotask(() => script.onload?.()); } },
};
const context = vm.createContext({
  chrome, document, console, AbortSignal,
  initAuroraBridge: (...args) => legacy.push(args),
  fetch: async url => { requests.push(url); return { ok: auroraOnline }; },
});
vm.runInContext(source, context);
const el = name => els.get(name);
const tick = async () => { await new Promise(resolve => setImmediate(resolve)); };

assert.equal(el('frame').src, 'chrome-extension://test/scratchpad-embed/index.html');
assert.equal(el('frame').hidden, false);
assert.equal(el('offline').hidden, true);
assert.equal(el('vesper-mode').attrs['aria-pressed'], 'true');
assert.equal(requests.length, 0, 'opening Vesper must never ping the legacy server');
assert.deepEqual(scripts, [], 'legacy bridge must not start automatically');

el('aurora-mode').click();
await tick();
assert.deepEqual(requests, ['http://localhost:7779/ping']);
assert.equal(el('offline').hidden, false, 'legacy status is shown only after explicit selection');
assert.equal(el('frame').hidden, true);
el('back-to-vesper').click();
assert.equal(el('offline').hidden, true);
assert.equal(el('frame').hidden, false);
assert.equal(el('frame').src, 'chrome-extension://test/scratchpad-embed/index.html');

auroraOnline = true;
el('aurora-mode').click();
await tick();
assert.deepEqual(scripts, ['nav-panes-host.js', 'aurora-bridge.js']);
assert.equal(legacy.length, 1);
assert.equal(el('frame').src, 'http://localhost:7779/ui/?surface=sidepanel');
assert.equal(el('offline').hidden, true);
assert.equal(el('frame').hidden, false);
el('vesper-mode').click();
assert.equal(el('frame').src, 'chrome-extension://test/scratchpad-embed/index.html');

console.log('VESPER_SIDEPANEL_FIRST_OK: Vesper default, legacy opt-in, offline isolation, switch-back');
