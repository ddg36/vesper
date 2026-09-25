import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const [background, manifestText, searchModule, runner, inicio] = await Promise.all([
  fs.readFile(path.join(root, 'extensions/aihub/background.js'), 'utf8'),
  fs.readFile(path.join(root, 'extensions/aihub/manifest.json'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/control-center/modules/search-module.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/control-center/home-action-runner.js'), 'utf8'),
  fs.readFile(path.join(root, 'ui/modules/inicio/view/inicio.js'), 'utf8'),
]);

const manifest = JSON.parse(manifestText);

assert.ok(manifest.permissions.includes('search'), 'Home necesita chrome.search para respetar el motor predeterminado');
assert.match(background, /_homeOptionalBrowserData/);
assert.match(background, /chrome\.windows\.getLastFocused/);
assert.doesNotMatch(background, /node\.id === '1'/, 'La raíz de favoritos no tiene un ID portable entre navegadores');
assert.match(background, /msg\.type === 'HOME_WEB_SEARCH'/);
assert.match(background, /chrome\.search\?\.query/);
assert.match(background, /capabilities: \{ \.\.\.capabilities, search:/);
assert.match(runner, /case 'browser\.search-web'/);
assert.match(searchModule, /Buscador predeterminado del navegador/);
assert.match(searchModule, /type: 'browser\.search-web'/);
assert.match(searchModule, /function BrowserTabIcon/);
assert.match(searchModule, /item\.favIconUrl/);
assert.doesNotMatch(searchModule, /search\.brave\.com|selectedEngine:\s*'brave'/);
assert.match(inicio, /capabilities: \{\}, errors: \{\}/);

const snapshotBlock = background.slice(
  background.indexOf("if (msg.type === 'HOME_BROWSER_SNAPSHOT')"),
  background.indexOf("if (msg.type === 'HOME_URL_SUGGEST')"),
);
assert.match(snapshotBlock, /_homeOptionalBrowserData\('tabs'/);
assert.match(snapshotBlock, /_homeOptionalBrowserData\('bookmarks'/);
assert.match(snapshotBlock, /_homeOptionalBrowserData\('topSites'/);
assert.match(snapshotBlock, /_homeOptionalBrowserData\('sessions'/);
assert.doesNotMatch(snapshotBlock, /chrome\.bookmarks\.getTree\(\),\s*chrome\.topSites\.get\(\)/s,
  'Una API opcional no debe derribar el snapshot entero');

console.log('HOME_CROSS_BROWSER_OK');
