import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const [shell, inicio, manager, css, tabsCss, phaseDoc] = await Promise.all([
  fs.readFile(path.join(cc, 'home-shell.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
  fs.readFile(path.join(cc, 'instance-manager.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/inicio.css'), 'utf8'),
  fs.readFile(path.join(root, 'ui/components/icon-tabs.css'), 'utf8'),
  fs.readFile(path.join(cc, 'PHASE-7-INDICATORS-LIFECYCLE.md'), 'utf8'),
]);

assert.match(shell, /moduleIndicators/);
assert.match(shell, /getBadge=\$\{module => moduleIndicators/);
assert.match(shell, /activeInstances/);
assert.match(shell, /home-cc-instance-picker/);
assert.match(shell, /onFocusInstance/);
assert.match(shell, /onCloseInstance/);
assert.match(shell, /Duplicar/);
assert.match(shell, /Cerrar instancia actual/);
assert.match(inicio, /function moduleIndicators/);
assert.match(inicio, /requiresAttention/);
assert.match(inicio, /runtimeActive/);
assert.match(inicio, /Agent está ejecutándose\. Detén la ejecución antes de cerrar esta instancia/,
  'una ejecución Agent activa no se puede desmontar accidentalmente');
assert.match(inicio, /target\.searchParams\.set\('homeInstance', instance\.id\)/,
  'openInTab debe conservar identidad persistente de instancia');
assert.match(manager, /background\(id\)/);
assert.match(manager, /duplicate\(id/);
assert.match(manager, /close\(id\)/);
assert.match(tabsCss, /\.au-icon-tab-badge/);
assert.match(css, /\.home-cc-instance-picker/);
assert.doesNotMatch(css.slice(css.indexOf('Phase 7')), /animation\s*:[^;]*infinite|backdrop-filter/i);
assert.match(phaseDoc, /Middle-click/);
assert.match(phaseDoc, /running Agent cannot be closed|running Agent/i);

console.log('HOME_CONTROL_CENTER_PHASE7_OK');
