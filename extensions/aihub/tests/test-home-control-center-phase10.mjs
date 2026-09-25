import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const [state, layout, caps, editor, shell, host, inicio, launchpad, homeData, css, app, pyCaps, pyRouter, doc] = await Promise.all([
  fs.readFile(path.join(cc, 'home-state-store.js'), 'utf8'),
  fs.readFile(path.join(cc, 'home-layout.js'), 'utf8'),
  fs.readFile(path.join(cc, 'capability-registry.js'), 'utf8'),
  fs.readFile(path.join(cc, 'home-editor.js'), 'utf8'),
  fs.readFile(path.join(cc, 'home-shell.js'), 'utf8'),
  fs.readFile(path.join(cc, 'module-host.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/launchpad-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/scripts/home-data.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/inicio.css'), 'utf8'),
  fs.readFile(path.join(root, 'ui/app.js'), 'utf8'),
  fs.readFile(path.join(root, 'src/home/capabilities.py'), 'utf8'),
  fs.readFile(path.join(root, 'src/home/router.py'), 'utf8'),
  fs.readFile(path.join(cc, 'PHASE-10-EDIT-CAPABILITIES.md'), 'utf8'),
]);

assert.match(state, /HOME_STATE_VERSION = 2/);
assert.match(state, /moduleOpenStrategies/);
assert.match(state, /setModuleOpenStrategy/);
assert.match(state, /resetLayout/);
assert.match(layout, /resolveHomeModules/);
assert.match(layout, /moveModuleOrder/);
assert.match(caps, /createCapabilityRegistry/);
assert.match(caps, /replaceSource/);
assert.match(caps, /risk/);
assert.match(editor, /Editar Home/);
assert.match(editor, /draggable=\$\{draggable\}/);
assert.match(editor, /Abrir aquí/);
assert.match(editor, /Nueva tab/);
assert.match(editor, /Segundo plano/);
assert.match(shell, /home-cc-live-surface/);
assert.match(shell, /home-cc-edit-surface/);
assert.match(shell, /onPrimaryOpen/);
assert.match(host, /interactive = true/);
assert.match(inicio, /interactive=\$\{!editMode\}/);
assert.match(shell, /Alt\+n is intentionally always an internal Home switch/);
assert.match(inicio, /homeCapabilityRegistry/);
assert.match(inicio, /loadHomeCapabilities/);
assert.match(inicio, /resolveHomeModules/);
assert.match(inicio, /homeStateStore\.getModuleOpenStrategy/);
assert.match(inicio, /visibleCount <= 1/);
assert.match(launchpad, /Disponible en Vesper/);
assert.match(launchpad, /services\.refreshCapabilities/);
assert.match(homeData, /\/home\/capabilities/);
assert.match(pyCaps, /discover_home_capabilities/);
assert.match(pyCaps, /local\.workspace/);
assert.match(pyRouter, /@get\("\/home\/capabilities"\)/);
assert.match(app, /v(?:30-home-control-center-phase10|31-home-control-center-phase11|40-favorites)/);
assert.match(css, /Phase 10 · edit mode \+ capability discovery/);
const phase10Css = css.slice(css.indexOf('Phase 10 · edit mode + capability discovery'));
assert.doesNotMatch(phase10Css, /backdrop-filter|animation\s*:/, 'Phase 10 should stay compositor-light');
assert.doesNotMatch(inicio, /setInterval\s*\(/, 'Home discovery must not add a heartbeat');
assert.match(doc, /bounded, read-only discovery/i);
assert.match(doc, /does \*\*not\*\* scan ports/i);

console.log('HOME_CONTROL_CENTER_PHASE10_OK');
