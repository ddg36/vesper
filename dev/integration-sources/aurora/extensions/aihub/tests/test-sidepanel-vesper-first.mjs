// Vesper's sidepanel exposes real browser tools through a compact icon-only surface.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const load = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const html = load('sidepanel.html');
const source = load('sidepanel.js');

assert.match(html, /src="scratchpad-embed\/index\.html"/);
assert.match(html, /id="browser-mode"/);
assert.match(html, /id="tool-tabs"/);
assert.match(html, /id="tool-capture"/);
assert.match(html, /id="tool-bold"/);
assert.ok((html.match(/<svg /g) || []).length >= 9, 'Vesper navigation uses SVG icons');
assert.doesNotMatch(html, /id="aurora-mode"/);
assert.doesNotMatch(source, /localhost:7779/, 'legacy backend is no longer required');
assert.doesNotMatch(html, /<button[^>]*>\s*(Vesper|Aurora|Descargas|Capturas)\s*<\/button>/);

class Element {
  constructor(id = '') {
    this.id = id;
    this.src = id === 'frame' ? 'chrome-extension://test/scratchpad-embed/index.html' : '';
    this.hidden = id === 'browser-panel' || id === 'browser-frame' || id === 'browser-notice';
    this.disabled = false;
    this.attrs = {};
    this.events = {};
    this.children = [];
    this.textContent = '';
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name]; }
  addEventListener(type, cb) { this.events[type] = cb; }
  querySelector(selector) { return selector === 'svg' ? new Element('svg') : null; }
  cloneNode() { return new Element(this.id); }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.children = items; }
  click() { return this.events.click?.(); }
}
const ids = ['frame', 'browser-panel', 'browser-frame', 'browser-list', 'browser-notice',
  'vesper-mode', 'browser-mode', 'open-popup-btn', 'reload-ext-btn', 'tool-tabs',
  'tool-bookmarks', 'tool-capture', 'downloads-toggle-btn', 'tool-bold'];
const elements = new Map(ids.map(id => [id, new Element(id)]));
const el = name => elements.get(name);
let activeTabs = [
  { id: 2, title: 'Vesper testing', active: true, url: 'https://example.com/' },
  { id: 3, title: 'Docs', active: false, url: 'https://example.org/' },
];
let boldStates = { addonSteering: false };
const activated = [], created = [], messages = [];
let popupOpened = 0;
let reloaded = 0;

const chrome = {
  runtime: {
    getURL: path => 'chrome-extension://test/' + path,
    async sendMessage(message) {
      messages.push(message);
      if (message.type === 'AURORA_ADDONS_GET') return { ok: true, states: boldStates };
      if (message.type === 'AURORA_ADDONS_SET') {
        boldStates = message.states;
        return { ok: true };
      }
      return { ok: true };
    },
    reload() { reloaded++; },
  },
  tabs: {
    query: async () => activeTabs,
    update: async (id, opts) => { activated.push([id, opts]); },
    create: async opts => { created.push(opts); },
  },
  bookmarks: { getTree: async () => [{
    children: [{ title: 'Saved', children: [{ title: 'Vesper', url: 'https://vesper.example/' }] }],
  }] },
  action: { openPopup: async () => { popupOpened++; } },
};
const document = {
  getElementById: id => el(id),
  createElement: tag => new Element(tag),
};
vm.runInNewContext(source, { chrome, document, console, AbortSignal });

const tick = () => new Promise(resolve => setImmediate(resolve));
assert.equal(el('frame').hidden, false);
assert.equal(el('browser-panel').hidden, true);
assert.equal(el('vesper-mode').attrs['aria-selected'], 'true');
assert.equal(messages.length, 0, 'opening Scratchpad should not access other tools');

el('browser-mode').click();
await tick();
assert.equal(el('frame').hidden, true);
assert.equal(el('browser-panel').hidden, false);
assert.equal(el('browser-list').children.length, 2, 'browser tabs are rendered in the panel');
assert.equal(el('tool-tabs').attrs['aria-selected'], 'true');
el('browser-list').children[1].click();
await tick();
assert.equal(activated[0][0], 3);
assert.equal(activated[0][1].active, true);

el('tool-bookmarks').click();
await tick();
assert.equal(el('browser-list').children.length, 1);
el('browser-list').children[0].click();
await tick();
assert.equal(created[0].url, 'https://vesper.example/');

el('tool-capture').click();
assert.equal(el('browser-frame').src, 'chrome-extension://test/capture-popup.html');
assert.equal(el('browser-frame').hidden, false);
el('downloads-toggle-btn').click();
assert.equal(el('browser-frame').src, 'chrome-extension://test/downloads.html');
assert.equal(el('browser-list').hidden, true);

el('tool-bold').click();
await tick();
await tick();
assert.equal(boldStates.boldGreen, false, 'BOLD toggles through the existing extension API');
assert.equal(boldStates.addonSteering, false, 'unrelated add-on state is preserved');
assert.equal(el('tool-bold').attrs['aria-pressed'], 'false');

el('open-popup-btn').click();
await tick();
assert.equal(popupOpened, 1);
el('vesper-mode').click();
assert.equal(el('frame').hidden, false);
assert.equal(el('browser-panel').hidden, true);
assert.equal(el('frame').src, 'chrome-extension://test/scratchpad-embed/index.html');

el('reload-ext-btn').click();
await tick();
assert.equal(reloaded, 1);
assert.ok(messages.some(message => message.type === 'AURORA_ARM_EXPLICIT_RELOAD'));
console.log('VESPER_SIDEPANEL_ICON_SHELL_OK');
