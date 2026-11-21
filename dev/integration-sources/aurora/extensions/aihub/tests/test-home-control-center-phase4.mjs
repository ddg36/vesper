import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aurora-home-phase4-'));

async function loadAsMjs(name) {
  const source = await fs.readFile(path.join(cc, name), 'utf8');
  const target = path.join(temp, name.replace(/\.js$/, '.mjs'));
  await fs.writeFile(target, source);
  return import(pathToFileURL(target).href + `?t=${Date.now()}-${Math.random()}`);
}

const { createModuleRegistry } = await loadAsMjs('module-registry.js');
const registry = createModuleRegistry([
  { id: 'chat', title: 'Chat', keepAlive: true, mountPolicy: 'shared', load: async () => ({}) },
]);
assert.equal(registry.get('chat').mountPolicy, 'shared');

const [core, host, aiChat, palette, inicio, app, css, runtime] = await Promise.all([
  fs.readFile(path.join(cc, 'core-modules.js'), 'utf8'),
  fs.readFile(path.join(cc, 'module-host.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/ai-chat-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/components/nav/command-palette.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/app.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/inicio.css'), 'utf8'),
  fs.readFile(path.join(cc, 'home-command-runtime.js'), 'utf8'),
]);

assert.match(core, /id: 'ai-chat'[\s\S]*keepAlive: true[\s\S]*mountPolicy: 'shared'/);
assert.match(core, /modules\/ai-chat-module\.js/);
assert.match(host, /visitedShared/);
assert.match(host, /key: `shared:\$\{moduleId\}`/);
assert.match(host, /data-home-mount-policy/);
assert.match(aiChat, /chatActualId\.subscribe/);
assert.match(aiChat, /patchInstanceState/);
assert.match(aiChat, /claimedByOther/);
assert.match(aiChat, /<\$\{AIChat\} active=\$\{active\}/);
assert.match(palette, /homeCommandRegistry\.search/);
assert.match(palette, /requestHomeCommand/);
assert.match(runtime, /pending/);
assert.match(runtime, /8000/);
assert.match(inicio, /bindHomeCommandContext/);
assert.match(inicio, /HOME_COMMAND_TYPES\.CHAT_CREATE/);
assert.match(app, /enabled: split \? true : tab !== 'inicio'/,
  'AI Chat se desactiva en Home normal y sólo coexiste cuando Split lo solicita explícitamente');
assert.match(css, /\.home-ai-chat-module/);
assert.doesNotMatch(css.slice(css.lastIndexOf('AI Chat hosted by Home')), /backdrop-filter\s*:/);
assert.doesNotMatch(css.slice(css.lastIndexOf('AI Chat hosted by Home')), /animation\s*:[^;]*infinite/i);

console.log('HOME_CONTROL_CENTER_PHASE4_OK');
