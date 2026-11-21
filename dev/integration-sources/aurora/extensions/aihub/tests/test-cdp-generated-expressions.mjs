import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const expressions = [];
const chrome = {
  debugger: {
    onDetach: { addListener() {} },
    async attach() {},
    async detach() {},
    async getTargets() { return []; },
    async sendCommand(_source, method, params = {}) {
      if (method === 'Runtime.evaluate') {
        expressions.push(String(params.expression || ''));
        return { result: { value: JSON.stringify({ ok: true }) } };
      }
      if (method === 'Page.captureScreenshot') return { data: 'x' };
      return {};
    },
  },
};
const context = vm.createContext({
  globalThis: null, chrome, console, setTimeout, clearTimeout,
  URL, JSON, Object, Array, String, Number, Boolean, Promise, Map, Set,
  Date, RegExp, Error, DOMException,
});
context.globalThis = context;
vm.runInContext(source, context, { filename: 'cdp-deliver.js' });

for (const op of context.AuroraCdpDeliver.ops) {
  expressions.length = 0;
  try {
    await context.AuroraCdpDeliver.deliver({
      urlFragment: 'chatgpt.com', op,
      payload: { text: 'x', label: 'x', theme: { accent: '#112233' }, parte: 1, total: 2 },
      tabId: 1, targetUrl: 'https://chatgpt.com/c/test',
    });
  } catch (_) {}
  for (const expression of expressions) {
    assert.doesNotThrow(() => new Function(expression), `${op} generated invalid Runtime.evaluate JavaScript`);
  }
}

console.log('CDP_GENERATED_EXPRESSIONS_OK');
