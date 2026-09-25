import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.cwd();
const sourceDir = path.join(root, 'ui/modules/inicio/control-center');
const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vesper-home-phase10-'));

async function loadAsMjs(name) {
  const source = await fs.readFile(path.join(sourceDir, name), 'utf8');
  const target = path.join(tempDir, name.replace(/\.js$/, '.mjs'));
  await fs.writeFile(target, source);
  return import(pathToFileURL(target).href + `?t=${Date.now()}-${Math.random()}`);
}

const stateMod = await loadAsMjs('home-state-store.js');
const layoutMod = await loadAsMjs('home-layout.js');
const capabilityMod = await loadAsMjs('capability-registry.js');

const memory = new Map();
const storage = {
  getItem: key => memory.get(key) || null,
  setItem: (key, value) => memory.set(key, value),
};

// v1 data migrates in place and preserves prior layout fields.
memory.set(stateMod.HOME_STATE_KEY, JSON.stringify({
  version: 1,
  activeModule: 'agent',
  moduleOrder: ['agent', 'search'],
  hiddenModules: ['reminders'],
  pinnedModules: ['agent'],
  moduleStates: { search: { query: 'vesper' } },
}));
const store = stateMod.createHomeStateStore({ storage });
assert.equal(store.snapshot().version, 2);
assert.equal(store.getModuleOpenStrategy('agent'), 'current');
assert.equal(store.getModuleState('search').query, 'vesper');

store.setModuleOpenStrategy('agent', 'new-tab');
assert.equal(store.getModuleOpenStrategy('agent'), 'new-tab');
store.setModuleOpenStrategy('agent', 'current');
assert.equal(store.snapshot().moduleOpenStrategies.agent, undefined, 'current should remain implicit');
assert.throws(() => store.setModuleOpenStrategy('agent', 'peek'), /estrategia inválida/i);

const modules = [
  { id: 'search' }, { id: 'reminders' }, { id: 'launchpad' }, { id: 'ai-chat' }, { id: 'agent' },
];
const state = {
  moduleOrder: ['launchpad', 'search', 'agent', 'reminders', 'ai-chat'],
  hiddenModules: ['reminders'],
  pinnedModules: ['agent'],
};
assert.deepEqual(layoutMod.orderedModuleIds(modules, state), ['launchpad', 'search', 'agent', 'reminders', 'ai-chat']);
assert.deepEqual(
  layoutMod.resolveHomeModules(modules, state).map(item => item.id),
  ['agent', 'launchpad', 'search'],
  'pinned modules should resolve first; hidden modules and AI Chat (hosted por el tab principal) stay out of Home nav',
);
assert.deepEqual(
  layoutMod.resolveHomeModules(modules, state, { includeHidden: true, pinnedFirst: false }).map(item => item.id),
  ['launchpad', 'search', 'agent', 'reminders'],
);
assert.deepEqual(layoutMod.moveModuleOrder(modules, state, 'ai-chat', 'search'), ['launchpad', 'ai-chat', 'search', 'agent', 'reminders']);
assert.deepEqual(layoutMod.nudgeModuleOrder(modules, state, 'agent', -1), ['launchpad', 'agent', 'search', 'reminders', 'ai-chat']);

const capabilities = capabilityMod.createCapabilityRegistry();
let events = 0;
const off = capabilities.subscribe(() => events++);
capabilities.replaceSource('server', [
  { id: 'local.server', title: 'Vesper Server', kind: 'service', status: 'available', origin: 'local', risk: 'read' },
  { id: 'local.git', title: 'Git', kind: 'runtime', status: 'unavailable', origin: 'local', risk: 'read' },
]);
capabilities.replaceSource('browser', [
  { id: 'browser.tabs', title: 'Tabs', kind: 'browser', status: 'available', origin: 'browser', risk: 'read', metadata: { count: 8 } },
]);
assert.equal(capabilities.summary().total, 3);
assert.equal(capabilities.summary().available, 2);
assert.equal(capabilities.get('browser.tabs').metadata.count, 8);
assert.deepEqual(capabilities.list({ available: true }).map(item => item.id).sort(), ['browser.tabs', 'local.server']);

// Replacing one source must not erase records owned by another source.
capabilities.replaceSource('server', [
  { id: 'local.workspace', title: 'Workspace', kind: 'workspace', status: 'available', origin: 'local', risk: 'read' },
]);
assert.equal(capabilities.has('local.server'), false);
assert.equal(capabilities.has('browser.tabs'), true);
assert.equal(capabilities.has('local.workspace'), true);
assert.ok(events >= 3);
off();

store.resetLayout();
const reset = store.snapshot();
assert.deepEqual(reset.moduleOrder, []);
assert.deepEqual(reset.hiddenModules, []);
assert.deepEqual(reset.pinnedModules, []);
assert.deepEqual(reset.moduleOpenStrategies, {});
assert.equal(store.getModuleState('search').query, 'vesper', 'resetLayout must not erase module state');

console.log('HOME_PHASE10_LAYOUT_CAPABILITIES_OK');
