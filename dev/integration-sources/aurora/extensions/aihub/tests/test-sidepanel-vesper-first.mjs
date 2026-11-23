import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const html = readFileSync(new URL('../sidepanel.html', import.meta.url), 'utf8');
const src = readFileSync(new URL('../sidepanel.js', import.meta.url), 'utf8');
assert.match(html, /id="vesper-frame"/);
assert.doesNotMatch(html, /scratchpad-embed\/panel\.js|browser-tools\/panel\.js|id="browser-panel"/);
assert.match(src, /vesper_embed=1/);
assert.doesNotMatch(src, /localhost:7779/);

class Element {
  constructor(id) { this.id = id; this.hidden = id === 'vesper-frame' || id === 'retry'; this.textContent = ''; this.src = 'about:blank'; this.events = {}; }
  addEventListener(event, callback) { this.events[event] = callback; }
  click() { this.events.click?.(); }
}
const frame = new Element('vesper-frame');
const sent = [];
frame.contentWindow = { postMessage: (data, target) => sent.push({ data, target }) };
const elements = new Map(['vesper-frame','connection','connection-text','retry','legacy-notice','legacy-message','legacy-retry'].map(id => [id, id === 'vesper-frame' ? frame : new Element(id)]));
elements.get('legacy-notice').hidden = true;
const listeners = new Map();
const actions = [];
let enabled = true;
let authorized = true;
let base = 'http://127.0.0.1:7900';
let frameResponse = { status: 'ok', version:'0.7.21' };
const chrome = {
  runtime: {
    id: 'a'.repeat(32),
    getURL: path => 'chrome-extension://' + 'a'.repeat(32) + '/' + path,
    async sendMessage(message) {
      actions.push(message);
      if (message.type === 'vesper-base-url-get') return { url: base };
      if (message.type === 'AURORA_ADDONS_GET') return { ok: true, states: { boldGreen: enabled, addonSteering: true } };
      if (message.type === 'AURORA_ADDONS_SET') { enabled = message.states.boldGreen; assert.equal(message.states.addonSteering, true); return { ok: true }; }
      if (message.type === 'AURORA_VESPER_SCRATCHPAD_API') return authorized
        ? { ok: true, data: { user_name: 'test', client: 'extension' } }
        : { ok: false, status: 401, error: 'vesper.not_paired' };
      if (message.type === 'AURORA_CAPTURE_POPUP_PAGE') return { success: true, titulo: 'Vesper', contenido: 'captured' };
      if (message.type === 'AURORA_DL_LOCAL_JOBS') return { ok: true, data: { local: [{ id: 10, name: 'sample.zip', status: 'completed' }] } };
      if (message.type === 'CAPTURE_YOUTUBE') return { success:true, content:'a transcript' };
      if (message.type === 'AURORA_DL_REMOTE_JOBS') return { ok:true, data:{ remote:[{id:'r1',name:'remote.bin',status:'paused'}], remoteError:'' } };
      if (message.type === 'AURORA_DL_LOCAL_CONTROL' || message.type === 'AURORA_DL_CONTROL') return { ok:true, data:{ok:true} };
      if (message.type === 'AURORA_DL_CREATE') return { ok:true, data:{id:'download-temp-1'} };
      if (message.type === 'AURORA_DL_LOCAL') return { ok:true, data:{downloadId:11} };
      return { ok: true };
    },
    connect: () => ({ onDisconnect: { addListener() {} } }),
  },
  tabs: {
    query: async () => [{ id: 7, url: 'https://example.com/', title: 'Example', active: true },
      { id: 8, url: 'chrome://settings/', title: 'Internal' },
      { id: 9, url: 'https://www.youtube.com/watch?v=123', title: 'Video' }],
    update: async (id, options) => ({ id, ...options }),
  },
  windows: { getCurrent: async () => ({ id: 2 }) },
};
const window = { addEventListener(type, fn) { listeners.set(type, fn); } };
const document = { getElementById: id => elements.get(id),
  addEventListener() {}, hasFocus: () => true, visibilityState: 'visible' };
const timers = [];
const context = { chrome, document, window, console, URL, AbortSignal,
  fetch: async () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => frameResponse }),
  setTimeout: callback => { timers.push(callback); return timers.length; }, clearTimeout() {}, setInterval() {},
  queueMicrotask, crypto: { randomUUID: () => 'test-surface' },
  sessionStorage: { getItem: () => null, setItem() {} },
};
vm.runInNewContext(src, context);
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
await flush();
assert.equal(frame.src, 'http://127.0.0.1:7900/?vesper_embed=1');
assert.equal(frame.hidden, true, 'do not display an unverified iframe');
const receive = (origin, data, source = frame.contentWindow) => listeners.get('message')({ origin, source, data });
receive('https://example.com', { channel:'vesper-browser-v1', kind:'ready' });
assert.equal(frame.hidden, true, 'untrusted website cannot complete handshake');
receive(base, { channel:'vesper-browser-v1', kind:'ready' });
assert.equal(frame.hidden, false);
assert.equal(sent.at(-1).data.kind, 'init');
async function request(action, payload = {}, origin = base) {
  const id = sent.length + 1;
  const count = sent.length;
  receive(origin, { channel:'vesper-browser-v1', kind:'request', id, action, payload });
  await flush();
  return sent.length > count ? sent.at(-1).data : null;
}
assert.equal((await request('bold.get')).data.enabled, true);
assert.equal((await request('bold.set', { enabled:false })).data.enabled, false);
assert.equal(enabled, false);
assert.equal((await request('tabs.list')).data.length, 2);
assert.equal((await request('capture.page', {tabId:7})).data.contenido, 'captured');
assert.equal((await request('downloads.list')).data[0].name, 'sample.zip');
assert.equal((await request('capture.youtube', {tabId:9, extractionType:'markdown'})).data.content,'a transcript');
assert.equal((await request('capture.youtube', {tabId:8, extractionType:'markdown'})).ok,false);
assert.equal((await request('downloads.remote')).data.jobs[0].name,'remote.bin');
assert.equal((await request('downloads.action', {source:'remote',jobId:'r1',operation:'resume'})).ok,true);
assert.equal((await request('downloads.action', {source:'local',jobId:10,operation:'retry'})).ok,false);
assert.equal((await request('downloads.add-local', {url:'https://example.com/asset.zip'})).ok,true);
assert.equal((await request('downloads.add-local', {url:'file:///etc/passwd'})).ok,false);
assert.equal((await request('api', {path:'/auth/me',method:'GET'})).data.user_name, 'test');
assert.equal((await request('api', {path:'/settings/app-port'})).ok, false);
assert.equal((await request('capture.page', {tabId:8})).ok, false);
assert.equal(await request('bold.set', {enabled:true},'https://untrusted.example'), null);
authorized = false;
const before = enabled;
assert.equal((await request('bold.set', {enabled:true})).ok, false);
assert.equal(enabled, before, 'revoking pairing blocks native browser actions immediately');
assert.ok(sent.every(item => item.target === base && !JSON.stringify(item.data).includes('Bearer ')));
console.log('VESPER_LIVE_IFRAME_BRIDGE_OK');
