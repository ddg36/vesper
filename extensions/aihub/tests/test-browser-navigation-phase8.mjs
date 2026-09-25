import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const [agent, bg, builtin, help] = await Promise.all([
  fs.readFile('extensions/aihub/background/page-agent.js', 'utf8'),
  fs.readFile('extensions/aihub/background.js', 'utf8'),
  fs.readFile('src/tools/builtin.py', 'utf8'),
  fs.readFile('src/vigilia/router.py', 'utf8'),
]);

// Observation still uses the DOM, but actual click/type/hover/key paths are CDP input.
assert.match(agent, /data-vesper-ref/);
assert.match(agent, /bbox:/);
assert.match(agent, /shadowRoot/, 'vesper.browser debe ver controles dentro de Shadow DOM');
assert.match(agent, /deepElementFromPoint/, 'click_xy debe inspeccionar pixeles dentro de Shadow DOM');
assert.match(agent, /async function _conCdp/);
assert.match(agent, /Input\.dispatchMouseEvent/);
assert.match(agent, /Input\.insertText/);
assert.match(agent, /Input\.dispatchKeyEvent/);
assert.match(agent, /legacy_dom_action_disabled/);
assert.doesNotMatch(agent.slice(agent.indexOf('async function actuar'), agent.indexOf('async function hover')), /\.click\s*\(|dispatchEvent\s*\(|\.value\s*=/,
  'indexed actions must not mutate the page through DOM click/value events');

// Navigation primitives are explicit and remain workspace-scoped in the background dispatcher.
for (const command of ['page_hover', 'page_key', 'page_navigate', 'page_history', 'page_wait']) {
  assert.ok(bg.includes(`case '${command}'`), `${command} route missing`);
}
for (const tool of [
  'vesper.browser.hover', 'vesper.browser.key', 'vesper.browser.key_confirm',
  'vesper.browser.navigate', 'vesper.browser.wait',
]) assert.ok(builtin.includes(`name="${tool}"`), `${tool} contract missing`);
assert.match(builtin, /\("back", browser_back/);
assert.match(builtin, /\("forward", browser_forward/);
assert.match(builtin, /\("reload", browser_reload/);
assert.match(builtin, /name=f"vesper\.browser\.\{_name\}"/);
assert.match(builtin, /domains/);
assert.match(builtin, /exclude_domains/);
assert.match(agent, /Enter puede enviar formularios/);
assert.match(bg, /queHayEnImagen/, 'coordinate risk inspection must use the same HiDPI transform as the click');
assert.match(builtin, /"text": \{"type": "string"/, 'wait debe aceptar el atajo text además de kind/value');
assert.match(builtin, /requires_approval=True/);
assert.match(help, /vesper\.browser\.navigate/);
assert.match(help, /ref estable/);

// Browser automation indicator must be lightweight: no perpetual compositor work.
const indicator = agent.slice(agent.indexOf('function _indicador'), agent.indexOf('function _apagarIndicador'));
assert.doesNotMatch(indicator, /@keyframes|animation\s*:|backdrop-filter|drop-shadow|box-shadow/i);
assert.match(indicator, /linear-gradient/);

console.log('BROWSER_NAVIGATION_PHASE8_OK');
