import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const root = process.cwd();
const read = file => fs.readFile(`${root}/${file}`, 'utf8');

const [inicio, shell, host, core, search, css] = await Promise.all([
  read('ui/modules/inicio/view/inicio.js'),
  read('ui/modules/inicio/control-center/home-shell.js'),
  read('ui/modules/inicio/control-center/module-host.js'),
  read('ui/modules/inicio/control-center/core-modules.js'),
  read('ui/modules/inicio/control-center/modules/search-module.js'),
  read('ui/modules/inicio/inicio.css'),
]);

assert.match(inicio, /<\$\{HomeShell\}/, 'Inicio debe montar HomeShell');
assert.match(inicio, /<\$\{ModuleHost\}/, 'Inicio debe montar ModuleHost');
assert.doesNotMatch(inicio, /HOME_OPEN_VESPER_MODE/, 'No debe depender del handler inexistente HOME_OPEN_VESPER_MODE');
assert.doesNotMatch(inicio, /const HOME_MODES/, 'La navegación no debe vivir hardcodeada en Inicio');
assert.match(inicio, /homeStateStore\.setActiveModule/, 'El módulo activo debe vivir en HomeStateStore');

assert.match(shell, /onAuxClick/, 'HomeShell debe soportar middle-click');
assert.match(shell, /onContextMenu/, 'HomeShell debe soportar menú contextual');
assert.match(shell, /event\.altKey/, 'HomeShell debe soportar Alt+n');
assert.match(shell, /event\.ctrlKey \|\| event\.metaKey/, 'Ctrl/Cmd+click debe abrir aparte');

assert.match(host, /definition\.load\(\)/, 'ModuleHost debe cargar módulos por contrato');
assert.match(host, /useErrorBoundary/, 'Cada módulo debe tener aislamiento de crash');
assert.match(host, /definition\.keepAlive/, 'ModuleHost debe respetar keepAlive');
assert.match(host, /display:none/, 'Los módulos keepAlive deben poder quedar montados sin estar visibles');

for (const id of ['search', 'reminders', 'launchpad', 'ai-chat', 'agent']) {
  assert.match(core, new RegExp(`id: '${id}'`), `Falta core module ${id}`);
}
assert.equal((core.match(/load: \(\) => import\(/g) || []).length, 5, 'Cada core module debe declarar loader lazy');
assert.match(search, /stateStore\.patchModuleState\('search'/, 'Search debe persistir su estado');
assert.match(search, /raw\.startsWith\('>'\)/, 'Search debe aceptar comandos');
assert.match(search, /onAuxClick/, 'Los recursos de Search deben aceptar middle-click');

assert.doesNotMatch(css, /backdrop-filter\s*:/, 'El nuevo Home no debe introducir blur de backdrop');
assert.doesNotMatch(css, /animation\s*:[^;]*infinite/i, 'El nuevo Home no debe tener animaciones infinitas');
assert.match(css, /prefers-reduced-motion/, 'Home debe respetar reduced motion');

console.log('HOME_CONTROL_CENTER_PHASE2_OK');
