import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';

const root = process.cwd();
const cc = path.join(root, 'ui/modules/inicio/control-center');
const [activity, resume, registry, core, inicio, shell, search, chat, css, app, doc] = await Promise.all([
  fs.readFile(path.join(cc, 'activity-registry.js'), 'utf8'),
  fs.readFile(path.join(cc, 'resume-registry.js'), 'utf8'),
  fs.readFile(path.join(cc, 'module-registry.js'), 'utf8'),
  fs.readFile(path.join(cc, 'core-modules.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
  fs.readFile(path.join(cc, 'home-shell.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/search-module.js'), 'utf8'),
  fs.readFile(path.join(cc, 'modules/ai-chat-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/inicio.css'), 'utf8'),
  fs.readFile(path.join(root, 'ui/app.js'), 'utf8'),
  fs.readFile(path.join(cc, 'PHASE-9-CONTINUITY.md'), 'utf8'),
]);

assert.match(activity, /createActivityRegistry/);
assert.match(resume, /createResumeRegistry/);
assert.match(registry, /activity: typeof definition\.activity/);
assert.match(registry, /resume: typeof definition\.resume/);
assert.match(core, /activity: launchpadActivity/);
assert.match(core, /activity: agentActivity/);
assert.match(core, /resume: chatResume/);
assert.match(core, /resume: agentResume/);
assert.match(inicio, /homeActivityRegistry\.list/);
assert.match(inicio, /homeResumeRegistry\.list/);
assert.match(inicio, /options\.instanceId \? homeInstanceManager\.get/);
assert.match(shell, /home-cc-activity-strip/);
assert.match(shell, /onOpenActivityTab/);
assert.match(search, /home-search-resume/);
assert.match(search, /openContinuityItem/);
assert.match(chat, /chatTitle/);
assert.match(css, /Phase 9 · continuity/);
assert.doesNotMatch(css.slice(css.indexOf('Phase 9 · continuity')), /backdrop-filter|animation\s*:/);
assert.match(app, /v(?:29-home-control-center-phase9|30-home-control-center-phase10|31-home-control-center-phase11|40-favorites)/);
assert.match(doc, /continuity surface/i);

console.log('HOME_CONTROL_CENTER_PHASE9_OK');
