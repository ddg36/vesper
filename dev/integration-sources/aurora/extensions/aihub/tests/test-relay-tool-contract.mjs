import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = {
  globalThis: null,
  console,
  Object, Array, String, Number, Boolean, RegExp, Set, Map, Error, Promise,
  Uint8Array, TextEncoder, Date, File: class File {}, DataTransfer: class DataTransfer {},
  ClipboardEvent: class ClipboardEvent {}, KeyboardEvent: class KeyboardEvent {}, Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
};
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(
  'extensions/aihub/content-scripts/relay/relay-utils.js', 'utf8'), ctx);
const esBloqueToolPendiente = ctx.__auroraRelayV2.utils.esBloqueToolPendiente;
const readConfiguredCodeBlock = ctx.__auroraRelayV2.utils.readConfiguredCodeBlock;

assert.equal(esBloqueToolPendiente('```json\n{"tool":"aurora_help","args":{}}\n```'), true);
assert.equal(esBloqueToolPendiente('{"tool":"aurora_help","args":{}}'), false);
assert.equal(esBloqueToolPendiente('Explicación: {"tool":"aurora_help","args":{}}'), false);
assert.equal(esBloqueToolPendiente('```javascript\n{"tool":"aurora_help","args":{}}\n```'), false);
assert.equal(esBloqueToolPendiente('```json\n{"tool":"aurora_help"}\n```'), false);
assert.equal(esBloqueToolPendiente('[tool:aurora_help OK]'), false);

const textNode = text => ({ textContent: text, innerText: text });
const root = ({ selectors = {}, self = null } = {}) => ({
  querySelectorAll: selector => selectors[selector] || [],
  matches: selector => self === selector,
});

assert.equal(readConfiguredCodeBlock(root({
  selectors: { 'pre code, pre': [textNode('first'), textNode('last')] },
}), { readers: [{ kind: 'selector', selector: 'pre code, pre' }] }), 'last');

assert.equal(readConfiguredCodeBlock(root({
  selectors: { '.view-lines': [textNode('first'), textNode('monaco last')] },
}), { readers: [{ kind: 'monaco' }] }), 'monaco last');

const cm = Object.assign(textNode('ignored'), {
  querySelectorAll: selector => selector === '.cm-line'
    ? [textNode('const a = 1;'), textNode('const b = 2;')] : [],
});
assert.equal(readConfiguredCodeBlock(root({
  selectors: { '.cm-content': [cm] },
}), { readers: [{ kind: 'codemirror' }] }), 'const a = 1;\nconst b = 2;');

const ownPre = Object.assign(textNode('root code'), {
  querySelectorAll: () => [], matches: selector => selector === 'pre',
});
assert.equal(readConfiguredCodeBlock(ownPre, { readers: [{ kind: 'selector', selector: 'pre' }] }), 'root code');

assert.equal(readConfiguredCodeBlock(root({
  selectors: { 'pre code, pre': [textNode('legacy fallback')] },
})), 'legacy fallback');

const contractCtx = {
  globalThis: null,
  document: { documentElement: { dataset: {} } },
  Object, Array, String, Number, Boolean, RegExp, Set, Map, Error, Promise,
};
contractCtx.globalThis = contractCtx;
vm.createContext(contractCtx);
vm.runInContext(readFileSync(
  'extensions/aihub/content-scripts/relay/relay-contract.js', 'utf8'), contractCtx);
const legacyAdapter = {
  id: 'legacy', version: 1, matches: () => true, capabilities: {},
  observe: Object.fromEntries([
    'getInput', 'getLatestAssistant', 'readAssistant', 'getUserTurnCount',
    'isGenerating', 'getConversationKey', 'getAssistantTurns', 'getTurnId',
  ].map(name => [name, () => null])),
  act: { insertText: () => false, submit: () => false },
};
assert.doesNotThrow(() => contractCtx.__auroraRelayV2.validateProviderAdapter(legacyAdapter));
assert.throws(() => contractCtx.__auroraRelayV2.validateProviderAdapter({
  ...legacyAdapter, codeBlock: { readers: [{ kind: 'selector' }] },
}), /codeBlock\.reader\.selector/);

console.log('RELAY_TOOL_CONTRACT_OK');
