import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(
  'extensions/aihub/content-scripts/relay/providers/relay-qwen.js', 'utf8');

let clicks = 0;
const turn = {
  id: '',
  getAttribute(name) { return name === 'data-message-id' ? 'turn-busy-1' : null; },
};
const card = {
  isConnected: true, hidden: false,
  textContent: 'Oops! There was an issue with the model response. Qwen3.8-Max is currently under high demand. Please try again later. Retry',
  innerText: 'Oops! There was an issue with the model response. Qwen3.8-Max is currently under high demand. Please try again later. Retry',
  parentElement: null,
  getAttribute() { return null; },
  getClientRects() { return [{}]; },
  closest(selector) { return selector === '.chat-response-message' ? turn : null; },
};
const retry = {
  isConnected: true, hidden: false,
  textContent: 'Retry', innerText: 'Retry', parentElement: card,
  getAttribute(name) { return name === 'aria-label' ? null : null; },
  getClientRects() { return [{}]; },
  closest() { return null; },
  click() { clicks += 1; },
};

class FakeTextarea {
  constructor() { this._value = ''; this.events = []; }
  get value() { return this._value; }
  set value(value) { this._value = String(value); }
  focus() { this.focused = true; }
  dispatchEvent(event) { this.events.push(event.type); return true; }
}
class FakeInput {}
class FakeEvent {
  constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
}
const composer = new FakeTextarea();
let sendClicks = 0;
const send = { click() { sendClicks += 1; } };
const stop = { click() {} };

const document = {
  documentElement: { dataset: {} },
  querySelector(selector) {
    if (selector === 'textarea.message-input-textarea') return composer;
    if (selector === 'button[aria-label="Send" i]:not([disabled])') return send;
    if (selector === 'button[aria-label*="Stop" i]') return stop;
    return null;
  },
  querySelectorAll(selector) {
    if (selector === 'button,[role="button"]') return [retry];
    if (selector === '[role="alert"],[class*="error" i],[class*="warning" i]') return [card];
    return [];
  },
};

let adapter = null;
const context = vm.createContext({
  globalThis: null, window: null, document,
  location: { hostname: 'chat.qwen.ai', pathname: '/c/test' },
  Object, Array, String, Number, Boolean, RegExp, Date, Math, Promise, WeakMap,
  MutationObserver: class MutationObserver {},
  InputEvent: FakeEvent, Event: FakeEvent,
  HTMLTextAreaElement: FakeTextarea, HTMLInputElement: FakeInput,
});
context.globalThis = context;
context.window = context;
context.__auroraRelayV2 = {
  registerProvider(value) { adapter = value; },
  utils: {},
};

vm.runInContext(source, context, { filename: 'relay-qwen.js' });
assert.ok(adapter, 'Qwen debe registrar su provider adapter');
assert.equal(adapter.version, 10);
assert.deepEqual(Array.from(adapter.codeBlock.readers, reader => `${reader.kind}:${reader.selector || ''}`),
  ['monaco:', 'codemirror:', 'selector:pre code, pre'],
  'Qwen debe soportar Monaco, CodeMirror y el renderer DOM nuevo');
assert.equal(adapter.observe.getInput(), composer,
  'debe resolver el composer Qwen actual');
assert.equal(adapter.observe.getSendControl(), send,
  'debe resolver Send por aria-label aunque cambie la clase CSS');
assert.equal(adapter.observe.getStopControl(), stop,
  'debe resolver el Stop accesible capturado en vivo');
assert.equal(adapter.observe.isGenerating(), true);
assert.equal(adapter.policies.authoritativeStop, true);
assert.equal(adapter.policies.stopConfirmsSubmit, true);
assert.equal(adapter.policies.maxSubmitAttempts, 1);
assert.equal(adapter.policies.retryRetainedComposerOnce, true);
const feedback = '[tool:bash OK]\n/home/deml';
assert.equal(adapter.act.insertText(composer, feedback), true,
  'debe devolver automáticamente el feedback al composer');
assert.equal(adapter.observe.readInputText(composer), feedback);
assert.deepEqual(composer.events, ['input', 'change']);
assert.equal(adapter.act.submit(composer), true,
  'debe intentar enviar el feedback insertado');
assert.equal(sendClicks, 1,
  'debe pulsar el Send semántico de Qwen');
assert.equal(adapter.act.submit(composer), true,
  'si Qwen retiene el mismo feedback, CDP debe poder reintentar el submit');
assert.equal(sendClicks, 2,
  'el adapter no debe deduplicar por texto y bloquear la recuperación del composer retenido');

const error = adapter.observe.getProviderError();
assert.ok(error, 'debe detectar el mensaje exacto de alta demanda de Qwen');
assert.equal(error.kind, 'backend-busy');
assert.equal(error.retryable, true);
assert.match(error.message, /high demand/i);
assert.equal(adapter.observe.retryLastTurn(error), true,
  'debe pulsar Retry cuando el error detectado sigue siendo el mismo');
assert.equal(clicks, 1);

assert.deepEqual(Array.from(adapter.policies.providerErrorRetry.delaysMs),
  [5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000]);
assert.equal(adapter.policies.providerErrorRetry.maxAttempts, 8);

console.log('QWEN_PROVIDER_AUTO_RETRY_OK');
