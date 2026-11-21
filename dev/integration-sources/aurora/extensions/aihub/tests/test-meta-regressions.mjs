// Regression suite for the Meta relay bugs found while debugging tool delivery.
// Runs the real source in a vm sandbox (no DOM library in this repo):
//   1. composer normalizes emoji (U+FE0F) -> insertText must still succeed
//   2. user bubble carries a "Today" label -> readUser must return only the message
//   3. JSON Tree widget -> reconstructed as valid JSON without switching to Raw
//   4. Enter typed in the visible contenteditable -> arms the watcher; ignored sends leave a reason
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = path => fs.readFileSync(path, 'utf8');
const metaSrc = read('extensions/aihub/content-scripts/relay/providers/relay-meta.js');
const arranqueSrc = read('extensions/aihub/content-scripts/vigilia/arranque.js');

// ---------- 1 + 2: adapter loaded into a sandbox ----------
class FakeTextArea {
  constructor(normalize) { this._normalize = normalize; this._value = ''; }
  dispatchEvent() { return true; }
}
Object.defineProperty(FakeTextArea.prototype, 'value', {
  get() { return this._value; },
  set(next) { this._value = this._normalize(String(next)); },
});

function loadAdapter(composer) {
  let adapter = null;
  const sandbox = {
    console,
    HTMLTextAreaElement: FakeTextArea,
    InputEvent: class { constructor(type, init) { Object.assign(this, { type }, init); } },
    Event: class { constructor(type, init) { Object.assign(this, { type }, init); } },
    MutationObserver: class { observe() {} },
    requestAnimationFrame: fn => { fn(); return 1; },
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    location: { hostname: 'www.meta.ai', pathname: '/prompt/test', href: 'https://www.meta.ai/prompt/test' },
    document: {
      title: 'Meta AI',
      documentElement: { dataset: {} },
      querySelector: selector => (selector === '[data-testid="composer-input"]' ? composer : null),
      querySelectorAll: () => [],
    },
    __auroraRelayV2: { registerProvider: value => { adapter = value; }, utils: {} },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(metaSrc, sandbox);
  assert.ok(adapter, 'relay-meta must register its adapter');
  return adapter;
}

// 1. The composer inserts U+FE0F after the lightning emoji, exactly as Meta does.
{
  const composer = new FakeTextArea(text => text.replaceAll('⚡', '⚡️'));
  const adapter = loadAdapter(composer);
  const payload = '[tool:web.fetch OK]\\n[2025-01-28]: \u{1F525}⚡SageAttention is now available';
  assert.equal(await adapter.act.insertText(composer, payload), true,
    'insertText must tolerate variation selectors added by the composer');
  assert.ok(composer.value.includes('⚡️'), 'the composer really normalized the text');

  const lossy = new FakeTextArea(text => text.slice(0, -1));
  const strict = loadAdapter(lossy);
  assert.equal(await strict.act.insertText(lossy, 'hello'), false,
    'a real content difference must still be reported as a failure');
}

// 2. The user bubble has the message in .bg-accent-surface and a "Today" label beside it.
{
  const adapter = loadAdapter(new FakeTextArea(text => text));
  const body = { innerText: '[tool:bash OK]\\nls\\n\\n[Aurora Extension:on]' };
  const bubble = {
    innerText: `${body.innerText}Today`,
    querySelector: selector => (selector === '[class~="bg-accent-surface"]' ? body : null),
  };
  assert.equal(adapter.observe.readUser(bubble), body.innerText, 'the "Today" label must not be part of the message');
  const plain = { innerText: ' hola ', querySelector: () => null };
  assert.equal(adapter.observe.readUser(plain), 'hola', 'falls back to the whole bubble when the layout changes');
}

// ---------- 3: JSON Tree widget -> JSON ----------
function extractConst(source, name) {
  const start = source.indexOf(`  const ${name} = `);
  assert.ok(start >= 0, `${name} must exist`);
  const end = source.indexOf('\n  };\n', start) + '\n  };\n'.length;
  return source.slice(start, end);
}

const arbolAJson = new Function(`${extractConst(metaSrc, 'arbolAJson')}\nreturn arbolAJson;`)();

const token = (cls, text) => ({ cls, text, removed: false, remove() { this.removed = true; } });
function fakeTree(tokens) {
  const tree = {
    cloneNode() {
      const copy = tokens.map(item => token(item.cls, item.text));
      return {
        querySelectorAll: selector => {
          const wanted = selector.split(',').map(part => part.trim().slice(1));
          return copy.filter(item => wanted.includes(item.cls));
        },
        get textContent() { return copy.filter(item => !item.removed).map(item => item.text).join(''); },
      };
    },
  };
  return { querySelector: selector => (selector === '.ur-json-tree' ? tree : null) };
}
const T = 'ur-json-node__toggle', B = 'ur-json-node__bracket', K = 'ur-json-node__key';
const C = 'ur-json-node__colon', S = 'ur-json-node__value--string', N = 'ur-json-node__value--number';
const SP = 'ur-json-node__spacer';

{
  const nested = fakeTree([
    token(T, '▶'), token(B, '{'),
    token(SP, ''), token(K, '"tool"'), token(C, ':'), token(S, '"aurora.web.search",'),
    token(T, '▶'), token(K, '"args"'), token(C, ':'), token(B, '{'),
    token(SP, ''), token(K, '"query"'), token(C, ':'), token(S, '"SageAttention v3",'),
    token(SP, ''), token(K, '"limit"'), token(C, ':'), token(N, '10'),
    token(SP, ''), token(B, '}'), token(SP, ''), token(B, '}'),
  ]);
  const json = arbolAJson(nested);
  assert.deepEqual(JSON.parse(json), { tool: 'aurora.web.search', args: { query: 'SageAttention v3', limit: 10 } });

  const collapsed = fakeTree([token(T, '▶'), token(B, '{'), token(K, '"tool"'), token(C, ':'), token(S, '"x"')]);
  assert.equal(arbolAJson(collapsed), null, 'an incomplete tree must fall back (Raw click) instead of returning bad JSON');
  assert.equal(arbolAJson({ querySelector: () => null }), null, 'a widget without a tree is not handled here');
}

// ---------- 4: send trigger in arranque.js ----------
function buildSendHandler() {
  const start = arranqueSrc.indexOf('    const contiene = (raiz, target) =>');
  const endMarker = 'void activarCicloTrasSubmit(motivo, baseline);\n    };';
  const end = arranqueSrc.indexOf(endMarker, start) + endMarker.length;
  assert.ok(start >= 0 && end > start, 'the send handler block must exist');
  const factory = new Function(
    'driver', 'bitacora', 'pausa', 'activarCicloTrasSubmit', 'baselineAntesDeSubmit',
    `let ultimoSubmitEn = 0;\n${arranqueSrc.slice(start, end)}\nreturn alIntentoEnvio;`,
  );
  const triggers = [];
  const logs = [];
  const node = (tag, parent = null, extra = {}) => {
    const item = { tagName: tag, parent, isContentEditable: false, ...extra };
    item.contains = other => { for (let n = other; n; n = n.parent) if (n === item) return true; return false; };
    return item;
  };
  const composer = node('TEXTAREA');
  const editor = node('DIV', null, { isContentEditable: true });
  const editorChild = node('P', editor);
  const sendButton = node('BUTTON');
  const other = node('TEXTAREA');
  const pausa = { activa: false };
  const handler = factory(
    { composer: () => composer, editorVisible: () => editor, botonEnviar: () => sendButton },
    { anotar: (...args) => logs.push(args) },
    pausa,
    (motivo) => triggers.push(motivo),
    () => ({ captured: true }),
  );
  return { handler, triggers, logs, nodes: { composer, editor, editorChild, sendButton, other }, pausa };
}

{
  const ctx = buildSendHandler();
  const enter = (target, extra = {}) => ({ type: 'keydown', key: 'Enter', isTrusted: true, shiftKey: false, target, ...extra });

  ctx.handler(enter(ctx.nodes.editorChild));
  assert.deepEqual(ctx.triggers, ['composer_enter'], 'Enter inside the visible editor must arm the watcher');

  const fresh = buildSendHandler();
  fresh.handler({ type: 'click', isTrusted: true, target: fresh.nodes.sendButton });
  assert.deepEqual(fresh.triggers, ['send_click']);

  const ignored = buildSendHandler();
  ignored.handler(enter(ignored.nodes.other));
  ignored.handler(enter(ignored.nodes.other));
  assert.deepEqual(ignored.triggers, [], 'Enter in an unrelated field must not arm the watcher');
  assert.equal(ignored.logs.length, 1, 'ignored sends are rate limited per reason');
  assert.equal(ignored.logs[0][2].razon, 'enter_fuera_del_composer');

  const untrusted = buildSendHandler();
  untrusted.handler(enter(untrusted.nodes.editorChild, { isTrusted: false }));
  assert.deepEqual(untrusted.triggers, []);
  assert.equal(untrusted.logs[0][2].razon, 'no_confiable');

  const paused = buildSendHandler();
  paused.pausa.activa = true;
  paused.handler(enter(paused.nodes.editorChild));
  assert.deepEqual(paused.triggers, []);
  assert.equal(paused.logs[0][2].razon, 'pausa_activa');

  const shifted = buildSendHandler();
  shifted.handler(enter(shifted.nodes.editorChild, { shiftKey: true }));
  assert.deepEqual([shifted.triggers, shifted.logs], [[], []], 'Shift+Enter is a newline, not a send');
}

console.log('META_REGRESSIONS_OK');
