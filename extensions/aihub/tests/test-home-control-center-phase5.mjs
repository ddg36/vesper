import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'vesper-home-phase5-'));

async function loadAsMjs(name) {
  const source = await fs.readFile(path.join(cc, name), 'utf8');
  const target = path.join(temp, name.replace(/\.js$/, '.mjs'));
  await fs.writeFile(target, source);
  return import(pathToFileURL(target).href + `?t=${Date.now()}-${Math.random()}`);
}

const { createModuleRegistry } = await loadAsMjs('module-registry.js');
const registry = createModuleRegistry([{
  id: 'agent', title: 'Agent', keepAlive: false,
  keepAliveWhen: instance => instance?.state?.runtimeActive === true,
  load: async () => ({}),
}]);
assert.equal(typeof registry.get('agent').keepAliveWhen, 'function');
assert.equal(registry.get('agent').keepAliveWhen({ state: { runtimeActive: true } }), true);
assert.equal(registry.get('agent').keepAliveWhen({ state: { runtimeActive: false } }), false);

const [toolbar, shell, inicio, host, core, aiHome, aiView, bridge, css] = await Promise.all([
  fs.readFile(path.join(cc, 'context-toolbar.js'), 'utf8'),
  fs.readFile(path.join(cc, 'home-shell.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
  fs.readFile(path.join(cc, 'module-host.js'), 'utf8'),
  fs.readFile(path.join(cc, 'core-modules.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/ai-chat-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/ai-chat/view/ai-chat.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/external-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/inicio.css'), 'utf8'),
]);

assert.match(toolbar, /HomeContextToolbar/);
assert.match(toolbar, /type === 'select'/);
assert.match(toolbar, /type === 'status'/);
assert.match(shell, /contextToolbar = null/);
assert.match(shell, /HomeContextToolbar/);
assert.match(inicio, /const \[contextToolbar, setContextToolbar\]/);
assert.match(inicio, /setContextToolbar: descriptor/);
assert.match(inicio, /HOME_COMMAND_TYPES\.AGENT_START/);
assert.match(inicio, /contextToolbar=\$\{contextToolbar\?\.moduleId === activeId/);
assert.match(aiHome, /homeEmbedded=\$\{true\}/);
assert.match(aiHome, /onHomeToolbarChange=\$\{publishToolbar\}/);
assert.match(aiView, /homeEmbedded = false/);
assert.match(aiView, /onHomeToolbarChange = null/);
assert.match(aiView, /ariaLabel: 'Controles de AI Chat'/);
for (const label of ['Model', 'Context', 'Tools', 'Files', 'Memory', 'Chat']) assert.match(aiView, new RegExp(`label: '${label}'`));
assert.match(aiView, /privacyLabel/);
assert.match(aiView, /!homeEmbedded && html`<div class=\$\{'ai-chat-session-bar/);
assert.match(host, /keepAliveFor/);
assert.match(host, /definition\.keepAliveWhen/);
assert.match(core, /keepAliveWhen: instance => instance\?\.state\?\.runtimeActive === true/);
assert.match(bridge, /agenteEstado\.subscribe/);
assert.match(bridge, /runtimeActive/);
assert.match(bridge, /home-agent-objective/);
assert.match(css, /\.home-cc-context-tools/);
assert.doesNotMatch(css.slice(css.indexOf('.home-cc-context-tools')), /backdrop-filter\s*:/);
assert.doesNotMatch(css.slice(css.indexOf('.home-cc-context-tools')), /animation\s*:[^;]*infinite/i);

console.log('HOME_CONTROL_CENTER_PHASE5_OK');
