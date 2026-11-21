import assert from 'node:assert/strict';
import fs from 'node:fs';

const host = fs.readFileSync('extensions/aihub/content-scripts/nav-panes-host.js', 'utf8');
const bridge = fs.readFileSync('extensions/aihub/aurora-bridge.js', 'utf8');
const labHost = fs.readFileSync('extensions/aihub/content-scripts/lab-preview-host.js', 'utf8');
const manifest = fs.readFileSync('extensions/aihub/manifest.json', 'utf8');
const newtab = fs.readFileSync('extensions/aihub/newtab.html', 'utf8');

// --- La lógica vive en un solo lugar: nav-panes-host.js -------------------
assert.match(host, /globalThis\.__auroraNavPanesHost = function installNavPanesHost\(\{ send, mapRect \}\)/,
  'nav-panes-host expone una fábrica parametrizada por send + mapRect');
assert.match(host, /layer\.id = 'nav-layer'/, 'monta su propia capa de iframes');
assert.match(host, /return \{ sync, action, park, frameUrl, dispose \}/, 'API estable para los dos puentes');

// Recargar toca SOLO el frame del panel pedido.
const action = host.slice(host.indexOf('function action'), host.indexOf('function frameUrl'));
assert.match(action, /const f = frames\.get\(id\);\s*\n\s*if \(!f\) return;/, 'action resuelve un único frame por paneId');
assert.match(action, /msg\.action === 'reload'\)\s*\{\s*reload\(f\)/s, 'reload actúa sobre ese frame');
assert.doesNotMatch(action, /for \(const .* of frames/, 'action nunca itera todos los frames');

// reload: recarga real same-origin, reasignación de src cross-origin, sin flash.
const reload = host.slice(host.indexOf('function reload'), host.indexOf('function park'));
assert.match(reload, /contentWindow\.location\.reload\(\)/, 'same-origin: reload real');
assert.match(reload, /f\.src = u;/, 'cross-origin: reasignar src');
assert.doesNotMatch(reload, /about:blank/, 'reload no hace bounce a about:blank');

// sync: hidden + vacío estaciona, no destruye. Sólo re-navega si la URL cambió.
const sync = host.slice(host.indexOf('function sync'), host.indexOf('function action'));
assert.match(sync, /if \(hidden && !list\.length\) \{ park\(\); return; \}/, 'hidden+vacío sólo estaciona');
assert.match(sync, /f\.dataset\.url !== targetUrl/, 'sólo re-navega si la URL cambió');
assert.match(host, /Date\.now\(\) - armedAt < 15000/, 'el arm de la pestaña se reintenta, no es de una sola vez');

// Rastreo de URL cross-origin.
assert.match(host, /msgBg\('AURORA_NAV_EXPECT', \{ paneId: id, url: u \}\)/, 'setSrc avisa la URL esperada al background');
assert.match(host, /msgBg\('AURORA_NAV_FORGET', \{ paneId: id \}\)/, 'al remover un frame se suelta su binding');

// --- El shell (aurora-bridge) delega en el host --------------------------
assert.match(bridge, /globalThis\.__auroraNavPanesHost\(\{ send: safeFramePostMessage, mapRect: rectDesdeAurora \}\)/,
  'el shell instala el host con su traductor de rects UI->shell');
assert.match(bridge, /_nav\?\.sync\(e\.data\.panes, e\.data\.hidden\)/, 'el shell enruta AURORA_NAV_PANES al host');
assert.match(bridge, /_nav\?\.frameUrl\(msg\.paneId, msg\.url\)/, 'el shell pasa AURORA_NAV_FRAME_URL al host');
assert.match(bridge, /caps:\s*\['llmPanes', 'navPanes'\]/, 'el HELLO del shell anuncia navPanes');
assert.doesNotMatch(bridge, /function syncNavPanes|function navAction/, 'el shell ya no duplica la lógica');
assert.match(newtab, /nav-panes-host\.js/, 'newtab.html carga nav-panes-host antes de aurora-bridge');

// --- Pestaña directa (lab-preview-host) también embebe iframes -----------
assert.match(manifest, /"content-scripts\/nav-panes-host\.js",\s*\n\s*"content-scripts\/lab-preview-host\.js"/,
  'el content script standalone carga nav-panes-host primero');
assert.match(labHost, /caps: \['labPreviewHost', 'navPanes'\]/, 'la pestaña directa anuncia navPanes en el HELLO');
assert.match(labHost, /globalThis\.__auroraNavPanesHost\(\{[\s\S]{0,220}mapRect: r => \(\{/,
  'la pestaña directa instala el host con mapRect identidad');
assert.match(labHost, /type === 'AURORA_NAV_PANES'\) \{ nav\?\.sync/, 'la pestaña directa enruta los paneles');
assert.match(labHost, /message\?\.type === 'AURORA_NAV_FRAME_URL'\) nav\?\.frameUrl/, 'recibe la URL real del background');

console.log('NAVIGATOR_BRIDGE_OK');
