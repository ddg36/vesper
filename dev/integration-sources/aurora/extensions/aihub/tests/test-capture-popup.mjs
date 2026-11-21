// Smoke test of the independent page/YouTube capture popup with fake Chrome APIs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync('extensions/aihub/capture-popup.html', 'utf8');
const background = readFileSync('extensions/aihub/background.js', 'utf8');
const source = readFileSync('extensions/aihub/capture-popup.js', 'utf8');
for (const id of ['mode-page','mode-youtube','tab-select','capture','yt-type','output','status','copy','save']) {
  assert.ok(html.includes('id="' + id + '"'), 'missing UI element: ' + id);
}
for (const id of ['aurora_capture_page_popup', 'aurora_capture_youtube_popup']) {
  assert.ok(background.includes(id), 'missing context menu: ' + id);
}
assert.match(background, /sendExtResult\(id, true, await capturePageContextForTab\(tab\)\)/);
assert.match(background, /msg\?\.type === 'AURORA_CAPTURE_POPUP_PAGE'/);

function element(id) {
  return {
    id, value: id === 'yt-type' ? 'withoutTimestamps' : '', textContent: '',
    disabled: false, hidden: false, attributes: {}, children: [], listeners: {},
    classList: {toggle(){}},
    setAttribute(name, value) {this.attributes[name] = value;},
    addEventListener(name, listener) {this.listeners[name] = listener;},
    replaceChildren() {this.children = []; this.value = '';},
    appendChild(child) {this.children.push(child); if (this.id === 'tab-select' && !this.value) this.value = child.value;},
  };
}
const ids = ['mode-page','mode-youtube','youtube-options','tab-select','tab-hint','yt-type',
  'refresh-tabs','capture','count','output','copy','save','status'];
const nodes = Object.fromEntries(ids.map(id => [id, element(id)]));
const calls = [];
let copied = '';
const chrome = {
  tabs: {query: async () => [
    {id:123, title:'Artículo', url:'https://example.org/a',active:true,windowId:1},
    {id:456, title:'Vídeo', url:'https://www.youtube.com/watch?v=abc',active:false,windowId:1},
  ]},
  runtime: {sendMessage: async msg => {
    calls.push(msg);
    if (msg.type === 'CAPTURE_YOUTUBE') return {success:true, content:'TRANSCRIPCIÓN REAL', title:'Vídeo'};
    if (msg.type === 'AURORA_CAPTURE_POPUP_PAGE') return {
      success:true,titulo:'Artículo',url:'https://example.org/a',contenido:'TEXTO EXTRAÍDO',seleccion:'',
    };
    throw Error('Unexpected message ' + msg.type);
  }},
};
const fakeDocument = {
  getElementById: id => nodes[id],
  createElement: name => element(name),
};
const context = {chrome,document:fakeDocument,location:{search:'?mode=page&tabId=123'},
  URL,URLSearchParams,Blob,navigator:{clipboard:{writeText:async value => {copied=value;}}},
  setTimeout};
vm.runInNewContext(source,context);
await new Promise(resolve => setTimeout(resolve,0));
assert.equal(nodes['tab-select'].value,'123');
await nodes.capture.listeners.click();
assert.equal(calls[0].type,'AURORA_CAPTURE_POPUP_PAGE');
assert.equal(calls[0].tabId,123);
assert.match(nodes.output.value,/TEXTO EXTRAÍDO/);
assert.equal(nodes.copy.disabled,false);
await nodes.copy.listeners.click();
assert.match(copied,/TEXTO EXTRAÍDO/);

nodes['mode-youtube'].listeners.click();
assert.equal(nodes['youtube-options'].hidden,false);
assert.equal(nodes.capture.disabled,true,'non-youtube tab must not allow YouTube capture');
nodes['tab-select'].value='456';
nodes['tab-select'].listeners.change();
assert.equal(nodes.capture.disabled,false);
await nodes.capture.listeners.click();
assert.equal(calls[1].type,'CAPTURE_YOUTUBE');
assert.equal(calls[1].tabId,456);
assert.equal(calls[1].windowId,1);
assert.equal(nodes.output.value,'TRANSCRIPCIÓN REAL');
assert.equal(nodes.status.textContent.includes('lista'),true);
console.log('AURORA_CAPTURE_POPUP_OK',calls.map(c=>c.type).join(','));
