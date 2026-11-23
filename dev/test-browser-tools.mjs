// Browser tool packaging contract: Vesper Basics compile into standalone assets.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
const root = resolve(import.meta.dirname, '..');
const sources = resolve(root, 'dev/integration-sources');
const ext = resolve(sources, 'aurora/extensions/aihub');
const source = readFileSync(resolve(root, 'app/ui/src/modules/extension/view/BrowserTools.tsx'), 'utf8');
const js = readFileSync(resolve(ext, 'browser-tools/panel.js'), 'utf8');
const css = readFileSync(resolve(ext, 'browser-tools/panel.css'), 'utf8');
const inventory = JSON.parse(readFileSync(resolve(sources, 'manifest.json'), 'utf8'));
const extension = JSON.parse(readFileSync(resolve(ext, 'manifest.json'), 'utf8'));
assert.match(source, /from '\/ui\/components\/basics\/button\/Button.tsx'/);
for (const basename of ['card', 'icon', 'input', 'native-select', 'switch', 'textarea', 'layout']) {
  assert.match(source, new RegExp(`/basics/${basename}/`));
}
const captureIds = ['capture', 'tab-select', 'output', 'copy', 'save', 'yt-type', 'youtube-options',
  'mode-page', 'mode-youtube', 'refresh-tabs', 'tab-hint', 'status', 'count'];
const downloadIds = ['url', 'new-target', 'add', 'intercept', 'notify', 'batch-urls', 'batch-count',
  'batch-add', 'remote-count', 'local-count', 'remote-connection', 'board-title', 'board-summary',
  'remote-warning', 'remote-settings', 'max-concurrent', 'speed-limit', 'search', 'sort', 'jobs',
  'pause-all', 'resume-all', 'retry-failed', 'clear-finished', 'refresh', 'copy-summary',
  'export-csv', 'last-update', 'notice'];
for (const id of [...captureIds, ...downloadIds]) {
  assert.ok(source.includes(`id="${id}"`) || source.includes(`'${id}'`),
    `controller requires missing Vesper Basics control: ${id}`);
}
for (const name of ['capture-popup', 'downloads']) {
  const html = readFileSync(resolve(ext, `${name}.html`), 'utf8');
  assert.match(html, /browser-tools\/panel.css/);
  assert.match(html, /type="module" src="browser-tools\/panel.js"/);
  assert.doesNotMatch(html, /src="(?:\.\.\/)?app\//);
  assert.ok(js.includes(`${name}.js`), `compiled UI must load ${name}.js`);
}
assert.match(css, /vesper-browser-tools/);
assert.match(css, /\[hidden\]\s*\{\s*display:\s*none\s*!important/);
assert.ok(js.length > 20000 && css.length > 2000);
assert.doesNotMatch(js, /from ["'](?:\/ui\/|\.\.\/)/, 'bundle cannot import source at runtime');
const reviewed = ['aurora/extensions/aihub/manifest.json',
  'aurora/extensions/aihub/capture-popup.html', 'aurora/extensions/aihub/capture-popup.js',
  'aurora/extensions/aihub/downloads.html', 'aurora/extensions/aihub/downloads.js',
  'aurora/extensions/aihub/browser-tools/panel.js', 'aurora/extensions/aihub/browser-tools/panel.css'];
for (const name of reviewed) {
  const row = inventory.files.find(entry => entry.path === name);
  assert.ok(row, `missing installer file inventory entry: ${name}`);
  const file = resolve(sources, name);
  assert.equal(row.bytes, statSync(file).size, `incorrect file size: ${name}`);
  assert.equal(row.sha256, createHash('sha256').update(readFileSync(file)).digest('hex'),
    `outdated source integrity hash: ${name}`);
}
assert.equal(extension.manifest_version, 3);
console.log('VESPER_BROWSER_TOOLS_SELF_CONTAINED_OK', extension.version, reviewed.length, 'reviewed files');
