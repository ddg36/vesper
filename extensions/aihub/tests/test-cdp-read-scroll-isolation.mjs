import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const start = source.indexOf('read: () => `') + 'read: () => `'.length;
const expression = source.slice(start, source.indexOf('`,', start));
let scrollIntoViewCalls = 0;
const host = { scrollTop: 17, clientHeight: 400, scrollHeight: 1000, overflowY: 'auto' };
const scroller = { scrollTop: 12, clientHeight: 200, scrollHeight: 1200, overflowY: 'auto', parentElement: host };
const wrapper = { scrollTop: 0, clientHeight: 100, scrollHeight: 1100, overflowY: 'hidden', parentElement: scroller };
const turn = { textContent: 'Sí 😎 **azul**', parentElement: wrapper, scrollIntoView() { scrollIntoViewCalls++; } };
const provider = { observe: {
  getAssistantTurns: () => [turn], getAssistantTurnCount: () => 1,
  readAssistant: node => node.textContent, getTurnId: () => 'turn-1', isGenerating: () => true,
} };
const context = vm.createContext({
  __vesperRelayV2: { findProvider: () => provider }, location: {},
  getComputedStyle: node => ({ overflowY: node.overflowY }),
});
for (let i = 0; i < 8; i++) {
  const snapshot = JSON.parse(vm.runInContext(expression, context));
  assert.equal(snapshot.texto, turn.textContent);
  turn.textContent += ' y más texto';
}
assert.equal(scrollIntoViewCalls, 0, 'polling must never scroll the iframe ancestors');
assert.equal(scroller.scrollTop, 12, 'reading materialized text must preserve the provider scroll');
assert.equal(host.scrollTop, 17, 'the Vesper host must stay still');
turn.textContent = '';
vm.runInContext(expression, context);
assert.equal(scroller.scrollTop, 1200, 'virtualized placeholders can materialize in their own scroller');
assert.equal(wrapper.scrollTop, 0, 'do not scroll hidden overflow wrappers');
assert.equal(host.scrollTop, 17);
console.log('CDP_READ_SCROLL_ISOLATION_OK');
