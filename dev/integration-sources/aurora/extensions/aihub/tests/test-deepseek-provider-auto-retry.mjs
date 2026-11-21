import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(
  'extensions/aihub/content-scripts/relay/provider-lifecycle.js', 'utf8');

let error = {
  id: '-79\u0000Messages too frequent. Try again later.',
  kind: 'backend-busy', message: 'Try again later.', retryable: true,
};
let generating = false;
let retryClicks = 0;
const input = { closest: () => null, parentElement: null };
const body = { isConnected: true, parentElement: null };
const documentListeners = new Map();
const document = {
  body, documentElement: { dataset: {} },
  addEventListener(type, fn) { documentListeners.set(type, fn); },
  removeEventListener(type) { documentListeners.delete(type); },
};

class FakeMutationObserver {
  constructor(callback) { this.callback = callback; this.connected = false; }
  observe(root, options) { this.root = root; this.options = options; this.connected = true; }
  disconnect() { this.connected = false; }
}

const messages = [];
const listeners = new Map();
const window = {
  top: null,
  addEventListener(type, fn) {
    const values = listeners.get(type) || [];
    values.push(fn); listeners.set(type, values);
  },
  removeEventListener(type, fn) {
    listeners.set(type, (listeners.get(type) || []).filter(value => value !== fn));
  },
  postMessage(message) { messages.push(message); },
};
window.top = window;

const adapter = {
  id: 'deepseek', version: 9, capabilities: { text: true, streaming: true },
  policies: {
    authoritativeStop: true,
    providerErrorRetry: {
      kinds: ['backend-busy'], delaysMs: [250], maxAttempts: 1,
      transitionTimeoutMs: 1000,
    },
  },
  observe: {
    getInput: () => input,
    getSendControl: () => null,
    getStopControl: () => generating ? {} : null,
    isGenerating: () => generating,
    getProviderError: () => error,
    retryLastTurn(expected) {
      if (!error || expected.id !== error.id) return false;
      retryClicks++;
      error = null;
      generating = true;
      return true;
    },
    getConversationKey: () => '/a/chat/s/test',
    getAssistantTurns: () => [], getUserTurns: () => [],
    getLatestAssistant: () => null, getTurnId: () => '',
  },
};

const context = vm.createContext({
  window, document, location: {
    hostname: 'chat.deepseek.com', origin: 'https://chat.deepseek.com',
    pathname: '/a/chat/s/test', href: 'https://chat.deepseek.com/a/chat/s/test',
    ancestorOrigins: [],
  },
  globalThis: null, MutationObserver: FakeMutationObserver,
  setTimeout, clearTimeout, queueMicrotask,
  Date, Math, Object, Array, Set, String, Boolean, Number, RegExp, URL,
});
context.globalThis = context;
context.__auroraRelayV2 = { findProvider: () => adapter };
vm.runInContext(source, context, { filename: 'provider-lifecycle.js' });

await new Promise(resolve => setTimeout(resolve, 350));
assert.equal(retryClicks, 1, 'Debe hacer un único clic cuando aparece backend-busy');
assert.equal(context.__auroraProviderLifecycle.stats().providerRetries, 1);
assert.equal(messages.filter(message => message.phase === 'provider-retry-clicked').length, 1);
assert.equal(messages.some(message => message.phase === 'start'), true,
  'El retry debe rearmar la captura de la respuesta nueva');

context.__auroraProviderLifecycle.dispose('test');
console.log('OK — DeepSeek: backend-busy dispara un retry acotado y rearma la captura');
