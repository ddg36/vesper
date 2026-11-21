import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const start = source.indexOf('function _vigiliaToolsSpec');
const end = source.indexOf('chrome.runtime.onMessage.addListener', start);
assert.ok(start >= 0 && end > start, 'tools helpers must exist in background.js');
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
  AURORA: 'http://aurora.test',
  _ensureToken: async () => 'test-token',
  _hdrs: () => ({ Authorization: 'test' }),
  fetch: async (url, options) => {
    const body = JSON.parse(options.body);
    if (String(url).endsWith('/vigilia/cancelar')) {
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
              feedback: '[tool:fail ERROR · 10 ms]\nboom\n\n[Aurora Extension message: continue the original task. Read the tool result above.]',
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
            feedback: `[tool:${body.tool} OK · 10 ms]\n${body.tool}-out\n\n[Aurora Extension message: continue the original task. Read the tool result above.]`,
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
// `AuroraVigiliaCdpGuard.create({ storage: chrome.storage.session })` en el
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
vm.runInContext(helpers, ctx, { filename: 'vigilia-tools-helpers.js' });

const toolsSpec = ctx._vigiliaToolsSpec;
const requestIds = ctx._vigiliaRequestIds;
const cancelBackend = ctx._vigiliaCancelBackend;
const executeTools = ctx._vigiliaExecuteTools;

// Normalización y límites del coordinador.
{
  const spec = toolsSpec({
    tools: [
      { id: 'a', tool: 'one', args: { x: 1 } },
      { id: 'b', tool: 'two', arguments: { y: 2 } },
    ],
  });
  assert.equal(spec.mode, undefined, 'no existe modo: siempre en orden');
  assert.equal(spec.tools.length, 2);
  assert.equal(spec.tools[0].id, 'a');
  assert.equal(spec.tools[1].args.y, 2, 'arguments se normaliza a args');
  assert.deepEqual(Array.from(spec.rejected), []);

  assert.equal(toolsSpec({ tool: 'read', args: {} }), null, 'una tool sola no es una lista');
  assert.ok(toolsSpec({ tools: [] }).error, 'una lista vacía se rechaza');
  const demas = Array.from({ length: 65 }, (_, i) => ({ id: `t${i}`, tool: 'one', args: {} }));
  assert.ok(toolsSpec({ tools: demas }).error, 'más de 64 tools se rechaza');
  assert.ok(toolsSpec({ tools: [{ id: 'x', tool: 'one' }, { id: 'x', tool: 'two' }] }).error, 'ids duplicados');
  assert.ok(toolsSpec({ tools: [{ tool: 'one', args: {}, arguments: {} }] }).error, 'args y arguments a la vez');
  // Una sola tool buena junto a rechazadas es una lista válida.
  const una = toolsSpec({ tools: [{ id: 'a', tool: 'one', args: {} }], rejected: [{ n: 2, error: 'roto' }] });
  assert.equal(una.tools.length, 1);
  assert.equal(una.rejected[0].n, 2);
}

// Los IDs reales de backend son deterministas y derivan del padre.
{
  const spec = toolsSpec({ tools: [
    { id: 'a', tool: 'one', args: {} },
    { id: 'b', tool: 'two', args: {} },
  ] });
  assert.deepEqual(Array.from(requestIds('parent', spec)), ['parent:a', 'parent:b']);
  assert.deepEqual(Array.from(requestIds('single-parent', null)), ['single-parent']);
}

// Cancelar pide una sola cancelación backend con todas sus tools.
{
  cancelCalls.length = 0;
  const result = await cancelBackend(['parent:a', 'parent:b', 'parent:a']);
  assert.equal(result.ok, true);
  assert.equal(cancelCalls.length, 1);
  assert.deepEqual(Array.from(cancelCalls[0].requestIds), ['parent:a', 'parent:b']);
  assert.deepEqual(Array.from(result.cancelled), ['parent:a', 'parent:b']);
}

// Siempre en orden: nunca hay más de una tool activa, aunque la primera tarde más.
{
  calls.length = 0;
  maxActive = 0;
  delays.clear();
  delays.set('one', 90);
  delays.set('two', 10);
  const spec = toolsSpec({ tools: [
    { id: 'a', tool: 'one', args: {} },
    { id: 'b', tool: 'two', args: {} },
  ] });
  const started = Date.now();
  const result = await executeTools(spec, {
    parentId: 'parent-seq', owner: {}, controller: new AbortController(),
  });
  const elapsed = Date.now() - started;

  assert.equal(maxActive, 1, 'las tools no se solapan');
  assert.ok(elapsed >= 95, `terminó sospechosamente rápido: ${elapsed}ms`);
  assert.deepEqual(calls.map(call => call.requestId), ['parent-seq:a', 'parent-seq:b']);
  assert.equal(result.kind, 'tool_result');
  assert.match(result.feedback, /^\[tools · 2\]/);
  assert.doesNotMatch(result.feedback, /parallel|sequence/);
  assert.deepEqual(Array.from(result.children, child => child.id), ['a', 'b']);
  assert.ok(result.feedback.indexOf('one-out') < result.feedback.indexOf('two-out'),
    'el resultado conserva el orden de escritura');
  assert.equal((result.feedback.match(/continue the original task/g) || []).length, 1,
    'el resultado agregado lleva una sola continuación');
}

// Las lecturas independientes comparten turno sin esperar por una lectura lenta.
{
  calls.length = 0;
  maxActive = 0;
  delays.clear();
  delays.set('read', 90);
  delays.set('grep', 10);
  const spec = toolsSpec({tools: [
    {id:'r1', tool:'read', args:{path:'a'}},
    {id:'r2', tool:'grep', args:{pattern:'x'}},
  ]});
  const started = Date.now();
  const result = await executeTools(spec, {
    parentId:'parallel-read', owner:{}, controller:new AbortController(),
  });
  const elapsed = Date.now() - started;
  assert.equal(maxActive, 2, 'lecturas independientes se solapan');
  assert.ok(elapsed < 160, 'las lecturas no deben serializarse');
  assert.deepEqual(Array.from(result.children, x=>x.id), ['r1','r2']);
  assert.ok(result.feedback.indexOf('read-out') < result.feedback.indexOf('grep-out'),
    'la salida sigue en el orden pedido');
}

// Una tool que falla no frena a las siguientes ni borra los demás resultados.
{
  calls.length = 0;
  maxActive = 0;
  delays.clear();
  const spec = toolsSpec({ tools: [
    { id: 'bad', tool: 'fail', args: {} },
    { id: 'good', tool: 'one', args: {} },
  ] });
  const result = await executeTools(spec, {
    parentId: 'partial', owner: {}, controller: new AbortController(),
  });
  assert.deepEqual(calls.map(call => call.requestId), ['partial:bad', 'partial:good'],
    'la segunda corre aunque la primera falló');
  assert.equal(result.ok, true);
  assert.equal(result.kind, 'tool_error');
  assert.match(result.feedback, /^\[tools · 2 · partial errors\]/);
  assert.match(result.feedback, /boom/);
  assert.match(result.feedback, /one-out/);
  assert.equal(result.children.find(child => child.id === 'good')?.ok, true);
  assert.equal(result.children.find(child => child.id === 'bad')?.ok, false);
}

// Los objetos que el parser rechazó no corren, pero el modelo los ve con su posición.
{
  calls.length = 0;
  delays.clear();
  const spec = toolsSpec({
    tools: [{ id: 'a', tool: 'one', args: {} }, { id: 'c', tool: 'two', args: {} }],
    rejected: [{ n: 2, error: 'invalid tool JSON: cortado' }],
  });
  const result = await executeTools(spec, {
    parentId: 'rej', owner: {}, controller: new AbortController(),
  });
  assert.equal(calls.length, 2, 'sólo corren las dos buenas');
  assert.equal(result.kind, 'tool_error');
  assert.match(result.feedback, /^\[tools · 3 · partial errors\]/);
  assert.match(result.feedback, /--- #2 · not run ---\n\[tool-request ERROR\]\ninvalid tool JSON: cortado/);
}

// Las dos rutas CDP (watcher automático y reproceso) arman la petición desde el
// hallazgo: si descartan `tools`, varias tools llegan al ejecutor sin nada que correr.
assert.equal((source.match(/\.\.\.\((?:ejecutable|hallazgo)\.tools\s*\? \{ tools: (?:ejecutable|hallazgo)\.tools, rejected:/g) || []).length, 2,
  'watcher y reproceso deben pasar tools + rejected al ejecutor');

// El reinyector refresca el parser de pestañas abiertas sólo si su piso sube con
// él: con el piso viejo (6) una pestaña con el parser anterior nunca se actualizaba.
const reinyector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const piso = Number(reinyector.match(/VIGILIA_PARSER_VERSION = (\d+);/)?.[1]);
const version = Number(fs.readFileSync('extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8')
  .match(/version: (\d+),/)?.[1]);
assert.ok(piso > 0 && piso === version, `piso del reinyector (${piso}) debe igualar la versión del parser (${version})`);

console.log('VIGILIA_VARIAS_TOOLS_COORDINADOR_OK');
