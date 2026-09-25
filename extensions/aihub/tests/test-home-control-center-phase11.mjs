import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const [universal, runner, caps, search, inicio, launchpad, css, app, bridge, extApp, pyCaps, doc] = await Promise.all([
  fs.readFile(path.join(cc, 'universal-search.js'), 'utf8'),
  fs.readFile(path.join(cc, 'home-action-runner.js'), 'utf8'),
  fs.readFile(path.join(cc, 'capability-registry.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/search-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/launchpad-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/inicio.css'), 'utf8'),
  fs.readFile(path.join(root, 'ui/app.js'), 'utf8'),
  fs.readFile(path.join(root, 'extensions/aihub/vesper-bridge.js'), 'utf8'),
  fs.readFile(path.join(root, 'extensions/aihub/app.js'), 'utf8'),
  fs.readFile(path.join(root, 'src/home/capabilities.py'), 'utf8'),
  fs.readFile(path.join(cc, 'PHASE-11-UNIVERSAL-SEARCH-ACTIONS.md'), 'utf8'),
]);

assert.match(universal, /buildUniversalSearchIndex/);
assert.match(universal, /browser\.recentlyClosed/);
assert.match(universal, /capability\.invoke/);
assert.match(runner, /HOME_ACTION_RISKS/);
assert.match(runner, /IRREVERSIBLE/);
assert.match(runner, /browser\.restore-session/);
assert.match(caps, /normalizeAction/);
assert.match(caps, /getAction/);
assert.match(search, /home-universal-item/);
assert.match(search, /ArrowDown/);
assert.match(search, /services\.executeHomeAction/);
assert.match(search, /executeCommandText\(raw\)/, 'explicit > grammar must remain intact');
assert.match(inicio, /runHomeAction/);
assert.match(inicio, /browserRequest: browserHomeRequest/);
assert.match(launchpad, /capability\.invoke/);
assert.match(pyCaps, /"actions"/);
assert.match(app, /v(?:31-home-control-center-phase11|40-favorites)/);
assert.match(bridge, /safeFramePostMessage/);
assert.match(bridge, /HELLO_MAX_ATTEMPTS/);
assert.doesNotMatch(bridge, /setInterval\(sendHello\s*,/);
assert.match(extApp, /setServerUrl/);
assert.match(css, /Phase 11 · universal search \+ typed capability actions/);
const phase11Css = css.slice(css.indexOf('Phase 11 · universal search + typed capability actions'));
assert.doesNotMatch(phase11Css, /backdrop-filter|animation\s*:/);
assert.doesNotMatch(inicio, /setInterval\s*\(/, 'Home Universal Search must stay event driven');
assert.match(doc, /Universal Search/);
assert.match(doc, /AI Chat bridge freeze fix/);

console.log('HOME_CONTROL_CENTER_PHASE11_OK');
