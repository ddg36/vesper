import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('extensions/aihub/background/page-agent.js', 'utf8');
const commands = [];
const listeners = { updated: [], removed: [] };
let url = 'https://example.test/start';
let status = 'complete';
let underPoint = { hay: true, tag: 'button', tipo: 'button', texto: 'Abrir', riesgoso: false };

const chrome = {
  scripting: {
    async executeScript({ func, args = [] }) {
      if (func.name === '_resolver') {
        return [{ result: {
          ok: true, idx: 2, ref: 'e-test-1', x: 120, y: 80,
          tag: 'button', tipo: 'button', texto: 'Abrir', campo: args?.[0]?.accion === 'escribir',
          riesgoso: false, valor: '', bbox: { x: 100, y: 70, width: 40, height: 20 },
        } }];
      }
      if (func.name === '_leerViewport') return [{ result: { ancho: 800, alto: 600, ratio: 2, scrollX: 0, scrollY: 0 } }];
      if (func.name === '_queHayEn') return [{ result: underPoint }];
      if (func.name === '_indexar') return [{ result: { firma: 'snap', elementos: [], texto: '', url, titulo: 'Test' } }];
      return [{ result: true }];
    },
  },
  debugger: {
    async attach() {},
    async detach() {},
    async sendCommand(_target, method, params) {
      commands.push({ method, params });
      if (method === 'Page.captureScreenshot') return { data: 'AAAA' };
      return {};
    },
  },
  tabs: {
    onUpdated: { addListener(fn) { listeners.updated.push(fn); }, removeListener(fn) { listeners.updated = listeners.updated.filter(v => v !== fn); } },
    onRemoved: { addListener(fn) { listeners.removed.push(fn); } },
    async get(tabId) { return { id: tabId, url, status, title: 'Test' }; },
    async update(tabId, patch) { if (patch.url) { url = patch.url; status = 'complete'; } return { id: tabId, url, status }; },
    async goBack() { url = 'https://example.test/back'; status = 'complete'; },
    async goForward() { url = 'https://example.test/forward'; status = 'complete'; },
    async reload() { status = 'complete'; },
  },
};

const ctx = { chrome, console, URL, setTimeout, clearTimeout, Math, Date };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(source, ctx);
const agent = ctx.AuroraPageAgent;
assert.ok(agent, 'AuroraPageAgent must be exported');

commands.length = 0;
const click = await agent.actuar(7, { idx: 2, ref: 'e-test-1', accion: 'clic', firmaEsperada: 'snap', aprobado: false });
assert.equal(click.ok, true);
assert.equal(commands.filter(c => c.method === 'Input.dispatchMouseEvent').length, 3,
  'indexed click must be dispatched through CDP mouse input');

commands.length = 0;
const type = await agent.actuar(7, { idx: 2, ref: 'e-test-1', accion: 'escribir', texto: 'hola', firmaEsperada: 'snap' });
assert.equal(type.ok, true);
assert.ok(commands.some(c => c.method === 'Input.insertText' && c.params.text === 'hola'));
assert.ok(commands.some(c => c.method === 'Input.dispatchKeyEvent'));

await assert.rejects(() => agent.tecla(7, 'Enter', [], false), /requiere aprobación|key_confirm|puede enviar/i);
commands.length = 0;
await agent.tecla(7, 'Tab', [], false);
assert.ok(commands.some(c => c.method === 'Input.dispatchKeyEvent' && c.params.key === 'Tab'));

commands.length = 0;
const move = await agent.mover(7, 400, 300);
assert.deepEqual(JSON.parse(JSON.stringify(move.css)), { x: 200, y: 150 }, 'image coordinates must be converted by devicePixelRatio');
assert.ok(commands.some(c => c.method === 'Input.dispatchMouseEvent' && c.params.type === 'mouseMoved'));

commands.length = 0;
const expectedPoint = { ...underPoint };
underPoint = { ...underPoint, texto: 'Pay now', riesgoso: true };
const movedTarget = await agent.clicEn(7, 400, 300, expectedPoint, false);
assert.equal(movedTarget.ok, false, 'coordinates must fail if target changes');
assert.equal(commands.length, 0, 'do not issue a CDP click on a moved target');
const blockedPoint = await agent.clicEn(7, 400, 300, underPoint, false);
assert.equal(blockedPoint.ok, false, 'risky coordinate requires approval');
const confirmedPoint = await agent.clicEn(7, 400, 300, underPoint, true);
assert.equal(confirmedPoint.ok, true, 'explicitly approved matching target can click');

const nav = await agent.navegar(7, 'https://example.test/next');
assert.equal(nav.ok, true);
assert.equal(nav.url, 'https://example.test/next');

console.log('PAGE_AGENT_CDP_ACTIONS_OK');
