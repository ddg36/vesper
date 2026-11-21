import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/page-agent.js', 'utf8');
const start = source.indexOf('  const _cdpQueues = new Map();');
const end = source.indexOf('  async function _clickCdp(', start);
assert.ok(start > 0 && end > start);
let active = new Map();
let maxActive = 0;
let failures = 0;
let detaches = 0;
const focusByTab = new Map();
const ctx = {
  Map, Promise,
  chrome: {
    debugger: {
      async attach({tabId}) {
        const count = (active.get(tabId) || 0) + 1;
        active.set(tabId, count);
        maxActive = Math.max(maxActive, count);
        if (count !== 1) throw new Error('Concurrent debugger attach to same tab');
      },
      async detach({tabId}) {
        detaches++;
        assert.notEqual(focusByTab.get(tabId), true, 'Input focus must reset before detach');
        active.set(tabId, (active.get(tabId) || 1) - 1);
      },
      async sendCommand({tabId}, method, params) {
        if (method !== 'Emulation.setFocusEmulationEnabled') throw Error('unexpected command ' + method);
        assert.equal(active.get(tabId), 1);
        focusByTab.set(tabId, params.enabled);
      },
    },
  },
};
vm.runInNewContext(source.slice(start, end), ctx);
const run = ctx._conCdp;
assert.equal(typeof run, 'function');
const operations = Array.from({ length: 20 }, (_, index) =>
  run(51, async ({tabId}) => {
    assert.equal(tabId, 51);
    assert.equal(active.get(tabId), 1);
    await new Promise(resolve => setTimeout(resolve, 2));
    if (index === 4) { failures++; throw Error('Expected simulated command failure'); }
    assert.equal(active.get(tabId), 1);
    return index;
  }).then(value => ({value}), error => ({error: error.message}))
);
const results = await Promise.all(operations);
assert.equal(results.filter(x => x.error).length, 1);
assert.equal(results.filter(x => x.value !== undefined).length, 19);
assert.equal(maxActive, 1);
assert.equal(active.get(51), 0);
assert.equal(detaches, 20);
const next = await run(51, async () => 'recovered');
assert.equal(next, 'recovered');
assert.equal(active.get(51), 0);
const focusedCalls = await Promise.all(Array.from({ length: 12 }, (_, index) =>
  run(51, async () => {
    assert.equal(focusByTab.get(51), true);
    await new Promise(resolve => setTimeout(resolve, 2));
    if (index === 3) throw Error('Input failure');
    return index;
  }, true).then(value => ({value}), error => ({error: error.message}))
));
assert.equal(focusedCalls.filter(x => x.error).length, 1);
assert.equal(focusedCalls.filter(x => x.value !== undefined).length, 11);
assert.equal(focusByTab.get(51), false);
assert.equal(active.get(51), 0);
assert.equal(maxActive, 1);
console.log('MCP_INPUT_FOCUS_RESTORED_AFTER_FAILURE_OK');
console.log('MCP_SAME_TAB_CDP_CONCURRENCY_OK', results.length, 'calls, max debugger overlaps', maxActive,
  'simulated failures recovered', failures);

// The real browser.move must not query the viewport twice. It is called
// frequently by agentic clients and each Chrome scripting round trip matters.
assert.equal((source.match(/async function mover\(/g) || []).length, 1);
const moveStart = source.indexOf('  async function mover(');
const moveEnd = source.indexOf('  globalThis.AuroraPageAgent', moveStart);
let viewportCalls = 0;
const moves = [];
const moveCtx = {
  Number, Math,
  _ratioPorTab: new Map([[8, 2]]),
  async _viewport() { viewportCalls++; return { ratio: 1.25 }; },
  async queHayEn(_id, x, y) { return { hay: true, x, y }; },
  async indicar() {},
  async _conCdp(_id, fn) { return fn({ tabId: 8 }); },
  chrome: { debugger: { async sendCommand(target, _method, params) { moves.push({target, params}); } } },
};
vm.runInNewContext(source.slice(moveStart, moveEnd), moveCtx);
const result = await moveCtx.mover(8, 400, 300);
assert.equal(viewportCalls, 1, 'move should read viewport exactly once');
assert.equal(result.css.x, 250);
assert.equal(result.css.y, 188);
assert.equal(moves.length, 1);
console.log('MCP_BROWSER_MOVE_SINGLE_VIEWPORT_OK');
