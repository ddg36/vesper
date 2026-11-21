import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const calls = [];
const detachListeners = [];
const chrome = {
  debugger: {
    onDetach: { addListener(fn) { detachListeners.push(fn); } },
    async attach(source, version) { calls.push({ source, method: 'Debugger.attach', params: { version } }); },
    async detach(source) { calls.push({ source, method: 'Debugger.detach', params: {} }); },
    async getTargets() { return []; },
    async sendCommand(source, method, params = {}) {
      calls.push({ source, method, params });
      // El marco de debug es un <div> inyectado por Runtime.evaluate: no usa
      // Page.getLayoutMetrics ni el dominio Overlay (fixed inset:0 se pega a los
      // bordes solo, sin medir viewport ni pelear con el zoom).
      if (method === 'Overlay.enable' || method === 'Overlay.highlightRect' || method === 'Overlay.hideHighlight') {
        throw new Error(`el indicador no debe usar ${method}`);
      }
      if (method === 'Runtime.evaluate') return { result: { value: true } };
      return {};
    },
  },
};

const timers = new Map();
let timerSeq = 0;
function fakeSetTimeout(fn, ms) { const id = ++timerSeq; timers.set(id, { fn, ms }); return id; }
function fakeClearTimeout(id) { timers.delete(id); }

const context = vm.createContext({
  globalThis: null, chrome, console,
  setTimeout: fakeSetTimeout, clearTimeout: fakeClearTimeout,
  URL, JSON, Object, Array, String, Number, Boolean, Promise, Map, Set,
  Date, RegExp, Error, DOMException, Math,
});
context.globalThis = context;
vm.runInContext(source, context, { filename: 'cdp-deliver.js' });
const deliver = context.AuroraCdpDeliver.deliver;

const evals = () => calls.filter(c => c.method === 'Runtime.evaluate').map(c => c.params.expression);

const base = {
  urlFragment: 'chatgpt.com', tabId: 42, targetUrl: 'https://chatgpt.com/c/x',
  payload: { label: 'Aurora visual test', theme: { accent: '#12ab34' } },
};

let result = await deliver({ ...base, op: 'debug_watch_indicator' });
assert.equal(result.ok, true);
assert.equal(result.via, 'dom_frame');
assert.equal(result.kind, 'watch');
let painted = evals().at(-1);
assert.doesNotThrow(() => new Function(painted), 'la expresión inyectada es JS válido');
assert.match(painted, /aurora-debug-frame/, 'el marco tiene un id estable');
assert.match(painted, /aria-hidden/, 'el marco se marca aria-hidden para el lector');
assert.match(painted, /COL = 'rgb\(18,171,52\)'/, 'el color viene del accent (#12ab34)');
assert.match(painted, /border:4px solid/, 'watch: una sola línea gruesa (4px)');
assert.match(painted, /position:fixed;inset:0/, 'se pega a los 4 bordes solo (fixed inset:0)');
assert.doesNotMatch(painted, /\.animate\(|@keyframes|<style|attachShadow|repeating-linear-gradient|hue-rotate|blur\(|will-change/,
  'sin animación, sin glow, sin gradiente, sin blur — cero costo de compositor');
assert.equal(timers.size, 0, 'active watch indicator must hold the debugger lease');

result = await deliver({ ...base, op: 'debug_indicator', payload: { label: 'tool', theme: { accent: '#ff5500' } } });
assert.equal(result.ok, true);
assert.equal(result.kind, 'debug');
painted = evals().at(-1);
assert.match(painted, /COL = 'rgb\(255,85,0\)'/, 'el indicador de tool usa su propio accent');
assert.match(painted, /border:6px solid/, 'debug (tool corriendo): línea aún más gruesa (6px)');

result = await deliver({ ...base, op: 'debug_indicator_clear' });
assert.equal(result.ok, true);
assert.equal(result.kind, 'watch', 'al limpiar el debug de tool se restaura el marco de watch');
assert.match(evals().at(-1), /COL = 'rgb\(18,171,52\)'/);

result = await deliver({ ...base, op: 'debug_watch_indicator_clear' });
assert.equal(result.ok, true);
assert.equal(result.present, false);
assert.match(evals().at(-1), /getElementById\("aurora-debug-frame"\)[^]*\.remove\(\)/, 'al limpiar todo se quita el nodo');
assert.ok([...timers.values()].some(timer => timer.ms === 15000),
  'when the final indicator clears, normal idle detach scheduling should resume (LEASE_IDLE_MS)');

// Direct targetId must use the iframe/OOPIF source rather than the top-level tab.
calls.length = 0;
timers.clear();
result = await deliver({
  urlFragment: 'chatgpt.com', targetId: 'iframe-7', targetUrl: 'https://chatgpt.com/',
  op: 'debug_watch_indicator', payload: { theme: { accent: '#abcdef' } },
});
assert.equal(result.ok, true);
const frameEval = calls.find(call => call.method === 'Runtime.evaluate');
assert.equal(JSON.stringify(frameEval?.source), JSON.stringify({ targetId: 'iframe-7' }));

console.log('CDP_OVERLAY_INDICATOR_OK');
