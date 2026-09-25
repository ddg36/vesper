import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const [surface, manager, inicio, app, bg, doc] = await Promise.all([
  fs.readFile(path.join(cc, 'surface-coordinator.js'), 'utf8'),
  fs.readFile(path.join(cc, 'instance-manager.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
  fs.readFile(path.join(root, 'extensions/aihub/app.js'), 'utf8'),
  fs.readFile(path.join(root, 'extensions/aihub/background.js'), 'utf8'),
  fs.readFile(path.join(cc, 'PHASE-8-TABS-SURFACES.md'), 'utf8'),
]);

assert.match(surface, /BroadcastChannel/);
assert.match(surface, /visibilitychange/);
assert.match(surface, /pagehide/);
assert.match(surface, /type === 'detach'/);
assert.doesNotMatch(surface, /setInterval\s*\(/, 'surface coordination must remain event-driven');
assert.match(manager, /external-sync/);
assert.match(manager, /addEventListener\?\.\('storage'/);
assert.match(inicio, /createHomeSurfaceCoordinator/);
assert.match(inicio, /homeSurfaceCoordinator\.mount/);
assert.match(inicio, /HOME_OPEN_MODULE_TAB/);
assert.match(bg, /msg\.type === 'HOME_OPEN_MODULE_TAB'/);
assert.match(bg, /homeInstance/);
assert.match(app, /for \(const key of \['tab', 'homeMode', 'homeInstance'\]\)/);
assert.match(doc, /true background opening|real Chrome tab/i);

console.log('HOME_CONTROL_CENTER_PHASE8_OK');
