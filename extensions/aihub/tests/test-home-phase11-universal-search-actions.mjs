import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vesper-home-phase11-'));

async function load(name) {
  const source = await fs.readFile(path.join(cc, name), 'utf8');
  const target = path.join(tempDir, name.replace(/\.js$/, '.mjs'));
  await fs.writeFile(target, source);
  return import(pathToFileURL(target).href + `?${Date.now()}-${Math.random()}`);
}

const search = await load('universal-search.js');
const actions = await load('home-action-runner.js');
const capsMod = await load('capability-registry.js');

const index = search.buildUniversalSearchIndex({
  modules: [{ id: 'agent', title: 'Agent', icon: 'brain', metadata: { detail: 'Ejecutar objetivos' } }],
  commands: [{ id: 'home.open.agent', title: 'Abrir Agent', description: 'Abre Agent', aliases: ['agent'], keywords: ['agente'], icon: 'brain' }],
  browser: {
    tabs: [{ id: 17, title: 'Vesper GitHub', url: 'https://github.com/example/vesper', active: true }],
    bookmarks: [{ id: 'b1', title: 'Vesper Docs', url: 'https://docs.example.test/vesper' }],
    recentlyClosed: [{ sessionId: 's1', title: 'CDP docs', url: 'https://developer.chrome.com/docs/extensions/reference/api/debugger' }],
    topSites: [],
  },
  personal: {
    shortcuts: [{ id: 1, label: 'Local UI', url: 'http://localhost:5173' }],
    launchers: [{ id: 'vesper-ui', name: 'Vesper UI', running: true, script: 'start.sh' }],
  },
  resumeItems: [{ id: 'chat:x', moduleId: 'ai-chat', instanceId: 'x', title: 'Vesper architecture', detail: 'Continuar conversación', updatedAt: Date.now() }],
  capabilities: [{ id: 'local.node', title: 'Node.js', detail: 'Runtime Node local', kind: 'runtime', origin: 'local', status: 'available', actions: [] }],
});

assert.ok(index.length >= 8);
const github = search.searchUniversal(index, 'vesper github');
assert.equal(github[0].category, 'tab');
assert.equal(github[0].action.type, 'browser.focus-tab');
assert.ok(search.searchUniversal(index, 'node')[0].id.includes('local.node'));
assert.equal(search.directNavigationResult('localhost:5173').action.payload.url, 'http://localhost:5173');
assert.equal(search.directNavigationResult('example.com').action.payload.url, 'https://example.com');

const calls = [];
const services = {
  activateModule: (id, opts) => calls.push(['module', id, opts]),
  openModuleInTab: (id, opts) => calls.push(['module-tab', id, opts]),
  focusBrowserTab: id => calls.push(['tab', id]),
  openUrl: (url, newTab) => calls.push(['url', url, newTab]),
  browserRequest: payload => calls.push(['browser-request', payload]),
  setNotice: message => calls.push(['notice', message]),
};

await actions.runHomeAction({ type: 'browser.focus-tab', risk: 'read', payload: { tabId: 17, url: 'https://github.com/example/vesper' } }, services);
assert.deepEqual(calls.pop(), ['tab', 17]);
await actions.runHomeAction({ type: 'browser.focus-tab', risk: 'read', payload: { tabId: 17, url: 'https://github.com/example/vesper' } }, services, { disposition: 'new-tab' });
assert.deepEqual(calls.pop(), ['url', 'https://github.com/example/vesper', true]);

const denied = await actions.runHomeAction(
  { type: 'notice', risk: 'write', label: 'Cambiar algo', payload: { message: 'x' } },
  services,
  { ui: { confirm: () => false } },
);
assert.equal(denied.cancelled, true);
assert.equal(calls.length, 0);

const allowed = await actions.runHomeAction(
  { type: 'notice', risk: 'irreversible', label: 'Borrar algo', payload: { message: 'confirmado' } },
  services,
  { ui: { prompt: () => 'CONFIRMAR' } },
);
assert.equal(allowed.ok, true);
assert.deepEqual(calls.pop(), ['notice', 'confirmado']);

const caps = capsMod.createCapabilityRegistry();
caps.register({
  id: 'local.workspace', title: 'Workspace', origin: 'local', risk: 'read',
  actions: [{ id: 'open', type: 'module.open', label: 'Abrir Launchpad', primary: true, payload: { moduleId: 'launchpad' } }],
});
assert.equal(caps.getAction('local.workspace', 'open').type, 'module.open');
assert.equal(caps.get('local.workspace').actions[0].primary, true);

console.log('HOME_PHASE11_UNIVERSAL_SEARCH_ACTIONS_OK');
