import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const sourceDir = path.join(root, 'ui/modules/inicio/control-center');
const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aurora-home-phase3-'));

async function loadAsMjs(name) {
  const source = await fs.readFile(path.join(sourceDir, name), 'utf8');
  const target = path.join(tempDir, name.replace(/\.js$/, '.mjs'));
  await fs.writeFile(target, source);
  return import(pathToFileURL(target).href + `?t=${Date.now()}-${Math.random()}`);
}

const [{ createModuleRegistry }, { createInstanceManager }, { createCommandRegistry }, { createCommandBus, HOME_COMMAND_TYPES }] = await Promise.all([
  loadAsMjs('module-registry.js'),
  loadAsMjs('instance-manager.js'),
  loadAsMjs('command-registry.js'),
  loadAsMjs('command-bus.js'),
]);

const registry = createModuleRegistry([
  { id: 'search', title: 'Search', keepAlive: true, load: async () => ({}), capabilities: { multipleInstances: false } },
  { id: 'ai-chat', title: 'AI Chat', maxInstances: 2, load: async () => ({}), capabilities: { multipleInstances: true } },
]);
const memory = new Map();
const storage = { getItem: key => memory.get(key) || null, setItem: (key, value) => memory.set(key, value) };
let clock = 1000;
let ids = 0;
const instances = createInstanceManager({ registry, storage, now: () => ++clock, idFactory: moduleId => `${moduleId}:test-${++ids}` });

const searchA = instances.ensure('search', { focus: true });
const searchB = instances.create('search', { focus: true });
assert.equal(searchA.id, searchB.id, 'módulos singleton deben reutilizar instancia');

const chatA = instances.create('ai-chat', { state: { conversation: 'a' } });
const chatB = instances.duplicate(chatA.id);
assert.notEqual(chatA.id, chatB.id, 'duplicate debe crear otra instancia multi-instance');
assert.deepEqual(chatB.state, { conversation: 'a' }, 'duplicate debe clonar estado');
assert.throws(() => instances.create('ai-chat'), /límite/i, 'maxInstances debe aplicarse');
instances.background(chatA.id);
assert.equal(instances.get(chatA.id).status, 'background');
instances.suspend(chatA.id);
assert.equal(instances.get(chatA.id).status, 'suspended');
instances.restore(chatA.id);
assert.equal(instances.get(chatA.id).status, 'ready');
instances.patchState(chatA.id, { draft: 'hola' });
assert.equal(instances.get(chatA.id).state.draft, 'hola');

const restoredInstances = createInstanceManager({ registry, storage, now: () => ++clock, idFactory: moduleId => `${moduleId}:restored-${++ids}` });
assert.equal(restoredInstances.list('ai-chat').length, 2, 'las instancias deben persistir');

const bus = createCommandBus();
let opened = '';
const off = bus.on(HOME_COMMAND_TYPES.MODULE_OPEN, payload => { opened = payload.moduleId; return opened; });
const commands = createCommandRegistry();
commands.register({
  id: 'home.open.agent', title: 'Abrir Agent', aliases: ['agent'], keywords: ['agente'],
  run: ({ input, context }) => context.bus.emit(HOME_COMMAND_TYPES.MODULE_OPEN, { moduleId: 'agent', draft: input.text }),
});
const executed = await commands.executeText('> agent reparar build', { bus });
assert.equal(executed.ok, true);
assert.equal(opened, 'agent', 'CommandRegistry debe desacoplarse por CommandBus');
assert.equal(commands.search('agente')[0].id, 'home.open.agent');
off();

const [inicio, host, shell, search, globalPalette] = await Promise.all([
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
  fs.readFile(path.join(sourceDir, 'module-host.js'), 'utf8'),
  fs.readFile(path.join(sourceDir, 'home-shell.js'), 'utf8'),
  fs.readFile(path.join(sourceDir, 'modules/search-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/components/nav/command-palette.js'), 'utf8'),
]);
assert.match(inicio, /createInstanceManager/);
assert.match(inicio, /homeCommandBus\.on\(HOME_COMMAND_TYPES\.MODULE_OPEN/);
assert.match(inicio, /homeInstance/);
assert.match(host, /data-home-instance/);
assert.match(host, /key=\$\{instance\.id\}/);
assert.match(shell, /Nueva instancia/);
assert.match(shell, /Duplicar vista/);
assert.match(search, /services\.executeCommandText/);
assert.doesNotMatch(search, /function commandTarget/, 'Search ya no debe conocer aliases de módulos');
assert.match(globalPalette, /activeTab\.value === 'inicio'/, 'Alt+n global no debe competir con Home');

console.log('HOME_CONTROL_CENTER_PHASE3_OK');
