import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const sourceDir = path.join(root, 'ui/modules/inicio/control-center');
const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'aurora-home-foundation-'));

async function loadAsMjs(name) {
  const source = await fs.readFile(path.join(sourceDir, name), 'utf8');
  const target = path.join(tempDir, name.replace(/\.js$/, '.mjs'));
  await fs.writeFile(target, source);
  return import(pathToFileURL(target).href + `?t=${Date.now()}`);
}

const registryMod = await loadAsMjs('module-registry.js');
const stateMod = await loadAsMjs('home-state-store.js');
const coreMod = await loadAsMjs('core-modules.js');

const registry = registryMod.createModuleRegistry();
for (const meta of coreMod.CORE_HOME_MODULES) {
  registry.register({ ...meta, load: async () => ({ default: () => null }) });
}
assert.deepEqual(registry.list().map(item => item.id), ['search', 'reminders', 'launchpad', 'ai-chat', 'agent']);
assert.equal(registry.get('agent').capabilities.multipleInstances, true);
assert.equal(registry.get('search').keepAlive, true);
assert.throws(() => registry.register({ id: 'search', title: 'Duplicate', load: async () => ({}) }), /duplicado/i);
assert.throws(() => registry.register({ id: 'Bad ID', title: 'Bad', load: async () => ({}) }), /id inválido/i);

const memory = new Map();
const storage = {
  getItem: key => memory.has(key) ? memory.get(key) : null,
  setItem: (key, value) => memory.set(key, value),
};
const store = stateMod.createHomeStateStore({ storage });
assert.equal(store.snapshot().activeModule, 'search');
store.setActiveModule('agent');
store.setModuleState('search', { query: 'linux scheduler', scrollTop: 120 });
store.patchModuleState('search', { selectedEngine: 'brave' });
assert.deepEqual(store.getModuleState('search'), {
  query: 'linux scheduler', scrollTop: 120, selectedEngine: 'brave',
});
const restored = stateMod.createHomeStateStore({ storage });
assert.equal(restored.snapshot().activeModule, 'agent');
assert.equal(restored.getModuleState('search').query, 'linux scheduler');

console.log('HOME_CONTROL_CENTER_FOUNDATION_OK');
