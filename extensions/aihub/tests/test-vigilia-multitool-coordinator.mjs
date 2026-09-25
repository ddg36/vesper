import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const start = source.indexOf('function _vigiliaBatchSpec');
const end = source.indexOf('chrome.runtime.onMessage.addListener', start);
assert.ok(start >= 0 && end > start, 'multi-tool helpers must exist in background.js');
const limites = fs.readFileSync('extensions/aihub/content-scripts/vigilia/limites.js', 'utf8');
const helpers = source.slice(start, end);

const calls = [];
const cancelCalls = [];
const delays = new Map();
let active = 0;
let maxActive = 0;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const ctx = vm.createContext({
  globalThis: null,
  console,
  Promise,
  Map,
  Set,
  String,
  Number,
  Boolean,
  Object,
  Array,
  Date,
  Error,
  DOMException,
  setTimeout,
  clearTimeout,
  VESPER: 'http://vesper.test',
  _ensureToken: async () => 'test-token',
  _hdrs: () => ({ Authorization: 'test' }),
  fetch: async (url, options) => {
    const body = JSON.parse(options.body);
    if (String(url).endsWith('/api/relay/cancel')) {
      cancelCalls.push(body);
      return {
        ok: true,
        async json() {
          return { ok: true, cancelled: [...(body.requestIds || [])], not_running: [] };
        },
      };
    }
    calls.push({ ...body, startedAt: Date.now() });
    active++;
    maxActive = Math.max(maxActive, active);
    try {
      await sleep(delays.get(body.tool) ?? 0);
      if (body.tool === 'fail') {
        return {
          ok: true,
          async json() {
            return {
              ok: true,
              kind: 'tool_error',
              feedback: '[tool:fail ERROR · 10 ms]\nboom\n\n[Vesper Extension message: continue the original task. Read the tool result above.]',
            };
          },
        };
      }
      return {
        ok: true,
        async json() {
          return {
            ok: true,
            kind: 'tool_result',
            feedback: `[tool:${body.tool} OK · 10 ms]\n${body.tool}-out\n\n[Vesper Extension message: continue the original task. Read the tool result above.]`,
          };
        },
      };
    } finally {
      active--;
    }
  },
});
ctx.globalThis = ctx;
// El tramo recortado de background.js arranca con
// `VesperVigiliaCdpGuard.create({ storage: chrome.storage.session })` en el
// tope: ese global lo publica otro archivo vía importScripts y `chrome` sólo
// existe en la extensión. Sin las dos cosas, el corte revienta con
// ReferenceError y el test no llega a probar nada del coordinador.
{
  const sesion = new Map();
  ctx.chrome = {
    storage: {
      session: {
        async get(keys) {
          const pedidas = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(pedidas
            .filter(key => sesion.has(key))
            .map(key => [key, sesion.get(key)]));
        },
        async set(items) {
          for (const [key, value] of Object.entries(items)) sesion.set(key, value);
        },
      },
    },
  };
}
vm.runInContext(
  fs.readFileSync('extensions/aihub/background/vigilia-cdp-guard.js', 'utf8'),
  ctx, { filename: 'vigilia-cdp-guard.js' });
vm.runInContext(limites, ctx, { filename: 'limites.js' });
vm.runInContext(helpers, ctx, { filename: 'vigilia-multitool-helpers.js' });

const batchSpec = ctx._vigiliaBatchSpec;
const requestIds = ctx._vigiliaRequestIds;
const cancelBackend = ctx._vigiliaCancelBackend;
const executeBatch = ctx._vigiliaExecuteBatch;

// Normalización y límites del coordinador.
{
  const spec = batchSpec({
    tool: 'multi_tool',
    args: {
      mode: 'parallel',
      tools: [
        { id: 'a', tool: 'one', args: { x: 1 } },
        { id: 'b', tool: 'two', args: { y: 2 } },
      ],
    },
  });
  assert.equal(spec.mode, 'parallel');
  assert.equal(spec.tools.length, 2);
  assert.equal(spec.tools[0].id, 'a');
}

// Los IDs reales de backend son deterministas y derivan del padre.
{
  const spec = batchSpec({
    tool: 'multi_tool',
    args: {
      mode: 'parallel',
      tools: [
        { id: 'a', tool: 'one', args: {} },
        { id: 'b', tool: 'two', args: {} },
      ],
    },
  });
  assert.deepEqual(Array.from(requestIds('parent', spec)), ['parent:a', 'parent:b']);
  assert.deepEqual(Array.from(requestIds('single-parent', null)), ['single-parent']);
}

// Cancelar un batch pide una sola cancelación backend con todos sus hijos.
{
  cancelCalls.length = 0;
  const result = await cancelBackend(['parent:a', 'parent:b', 'parent:a']);
  assert.equal(result.ok, true);
  assert.equal(cancelCalls.length, 1);
  assert.deepEqual(Array.from(cancelCalls[0].requestIds), ['parent:a', 'parent:b']);
  assert.deepEqual(Array.from(result.cancelled), ['parent:a', 'parent:b']);
}

// Paralelo real: los dos hijos deben estar activos simultáneamente.
{
  calls.length = 0;
  maxActive = 0;
  delays.clear();
  delays.set('one', 120);
  delays.set('two', 10); // termina primero, pero su salida debe seguir segunda
  const spec = batchSpec({
    tool: 'multi_tool',
    args: {
      mode: 'parallel',
      tools: [
        { id: 'a', tool: 'one', args: {} },
        { id: 'b', tool: 'two', args: {} },
      ],
    },
  });
  const controller = new AbortController();
  const started = Date.now();
  const result = await executeBatch(spec, {
    parentId: 'parent', owner: { tabId: 1 }, controller,
  });
  const elapsed = Date.now() - started;

  assert.equal(maxActive, 2, 'parallel mode must overlap child executions');
  assert.ok(elapsed < 210, `parallel batch took too long: ${elapsed}ms`);
  assert.equal(calls[0].requestId, 'parent:a');
  assert.equal(calls[1].requestId, 'parent:b');
  assert.equal(result.kind, 'tool_result');
  assert.match(result.feedback, /multi_tool parallel/);
  assert.match(result.feedback, /one-out/);
  assert.match(result.feedback, /two-out/);
  assert.deepEqual(Array.from(result.children, child => child.id), ['a', 'b'],
    'parallel results must preserve declaration order, not completion order');
  assert.ok(result.feedback.indexOf('one-out') < result.feedback.indexOf('two-out'),
    'aggregated feedback must preserve declaration order');
  assert.equal((result.feedback.match(/continue the original task/g) || []).length, 1,
    'aggregated feedback must contain one continuation only');
}

// Secuencia real: nunca debe haber más de un hijo activo.
{
  calls.length = 0;
  maxActive = 0;
  delays.clear();
  delays.set('one', 90);
  delays.set('two', 90);
  const spec = batchSpec({
    tool: 'multi_tool',
    args: {
      mode: 'sequence',
      tools: [
        { id: 'a', tool: 'one', args: {} },
        { id: 'b', tool: 'two', args: {} },
      ],
    },
  });
  const controller = new AbortController();
  const started = Date.now();
  const result = await executeBatch(spec, {
    parentId: 'parent-seq', owner: {}, controller,
  });
  const elapsed = Date.now() - started;

  assert.equal(maxActive, 1, 'sequence mode must not overlap child executions');
  assert.ok(elapsed >= 160, `sequence batch finished suspiciously fast: ${elapsed}ms`);
  assert.deepEqual(calls.map(call => call.requestId), ['parent-seq:a', 'parent-seq:b']);
  assert.equal(result.kind, 'tool_result');
}

// Un hijo puede fallar sin borrar los demás resultados.
{
  calls.length = 0;
  maxActive = 0;
  delays.clear();
  const spec = batchSpec({
    tool: 'multi_tool',
    args: {
      mode: 'parallel',
      tools: [
        { id: 'good', tool: 'one', args: {} },
        { id: 'bad', tool: 'fail', args: {} },
      ],
    },
  });
  const result = await executeBatch(spec, {
    parentId: 'partial', owner: {}, controller: new AbortController(),
  });
  assert.equal(result.ok, true);
  assert.equal(result.kind, 'tool_error');
  assert.match(result.feedback, /partial errors/);
  assert.match(result.feedback, /one-out/);
  assert.match(result.feedback, /boom/);
  assert.equal(result.children.find(child => child.id === 'good')?.ok, true);
  assert.equal(result.children.find(child => child.id === 'bad')?.ok, false);
}

console.log('VIGILIA_MULTITOOL_COORDINATOR_OK');
