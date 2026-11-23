import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
const source = readFileSync(new URL('../sidepanel.js', import.meta.url), 'utf8');
const extensionOrigin = 'chrome-extension://' + 'a'.repeat(32);
const base = 'http://127.0.0.1:7785';
const requests = [];
let backendVersion = '0.7.17';
const timers = [];
const el = id => ({ id, hidden: ['vesper-frame','legacy-notice','retry'].includes(id),
  src: 'about:blank', textContent: '', handlers: {},
  addEventListener(type, handler) { this.handlers[type] = handler; },
  click() { this.handlers.click?.(); } });
const ids = ['vesper-frame','legacy-notice','legacy-message','legacy-retry','connection','connection-text','retry'];
const elements = Object.fromEntries(ids.map(id => [id, el(id)]));
const iframeMessages = [];
elements['vesper-frame'].contentWindow = { postMessage(msg, origin) { iframeMessages.push({ msg, origin }); } };
const windowListeners = {};
const window = { addEventListener(name, callback) { windowListeners[name] = callback; } };
const chrome = {
  runtime: {
    id: 'a'.repeat(32),
    getURL: path => extensionOrigin + '/' + path,
    sendMessage: async message => {
      requests.push(message);
      if (message.type === 'vesper-base-url-get') return { url: base };
      return { ok:true };
    },
    connect: () => ({ onDisconnect:{ addListener() {} } }),
  },
  windows: { getCurrent: async () => ({ id:42 }) },
};
const context = { window,chrome,URL,AbortSignal,console,
  document: {getElementById:id => elements[id],addEventListener() {},visibilityState:'visible',hasFocus:()=>true},
  sessionStorage: {getItem:()=>null,setItem() {}}, crypto: {randomUUID:()=> 'test-id'},
  fetch: async () => ({ok:true,headers:{get:()=> 'application/json'},json: async () => ({status:'ok',version:backendVersion})}),
  setTimeout:fn => {timers.push(fn);return timers.length;}, clearTimeout() {}, setInterval() {}, queueMicrotask,
};
vm.runInNewContext(source, context);
const flush = async () => { for (let i=0; i<35; i++) await Promise.resolve(); };
await flush();
assert.equal(elements['vesper-frame'].src, extensionOrigin + '/scratchpad-embed/index.html');
assert.equal(elements['vesper-frame'].hidden,false, 'older Vesper must display working legacy editor');
assert.equal(elements['legacy-notice'].hidden,false);
assert.match(elements['legacy-message'].textContent,/0\.7\.17.*0\.7\.21/);
assert.equal(elements['connection'].hidden,true);
assert.equal(iframeMessages.length,0,'never bridge live UI commands to a legacy editor');
backendVersion='0.7.21';
elements['legacy-retry'].click();
await flush();
assert.equal(elements['vesper-frame'].src,base+'/?vesper_embed=1');
assert.equal(elements['vesper-frame'].hidden,true,'do not display live UI until origin-bound handshake');
assert.equal(elements['legacy-notice'].hidden,true);
windowListeners.message({origin:base,source:elements['vesper-frame'].contentWindow,
  data:{channel:'vesper-browser-v1',kind:'ready'}});
assert.equal(elements['vesper-frame'].hidden,false);
assert.equal(iframeMessages.at(-1).msg.kind,'init');
// Even when a >=0.7.21 frontend is broken, fail back to a working editor.
elements['legacy-retry'].click();
await flush();
assert.equal(elements['vesper-frame'].hidden,true);
timers.at(-1)();
assert.equal(elements['vesper-frame'].src,extensionOrigin+'/scratchpad-embed/index.html');
assert.equal(elements['vesper-frame'].hidden,false);
assert.match(elements['legacy-message'].textContent,/no respondió/);
console.log('VESPER_OLDER_SERVER_RECOVERY_OK');
