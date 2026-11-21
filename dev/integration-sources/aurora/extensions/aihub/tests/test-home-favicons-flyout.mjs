import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const mod = fs.readFileSync('ui/modules/inicio/control-center/modules/search-module.js', 'utf8');
const css = fs.readFileSync('ui/modules/inicio/inicio.css', 'utf8');

// --- Item 1: acceso rápido usa favicon real, nunca inicial como primera opción ---
assert.match(mod, /function faviconFor\(url, extId\)/, 'debe existir faviconFor');
// ShortcutIcon debe preferir favicon (item/known/faviconFor) antes que la inicial.
assert.match(
  mod,
  /const src = item\?\.favIconUrl \|\| known\?\.favIconUrl \|\| faviconFor\(item\?\.url, services\.extension\?\.id\)/,
  'ShortcutIcon debe resolver el favicon con faviconFor',
);
assert.doesNotMatch(mod, /origin\}\/favicon\.ico/, 'ya no debe caer al frágil origin/favicon.ico');
// broken deja de ser pegajoso al cambiar el src (extensión conecta tarde).
assert.match(mod, /useEffect\(\(\) => setBroken\(false\), \[src\]\)/, 'broken se resetea al cambiar src');

const slice = mod.match(/function safeHost\(url\)[\s\S]*?\n\}\n[\s\S]*?function faviconFor\(url, extId\) \{[\s\S]*?\n\}/)[0];
const ctx = { URL };
vm.createContext(ctx);
vm.runInContext(`${slice}; globalThis.faviconFor = faviconFor;`, ctx);
const F = ctx.faviconFor;
assert.equal(
  F('https://github.com/x', 'abcdefghabcdefghabcdefghabcdefgh'),
  'chrome-extension://abcdefghabcdefghabcdefghabcdefgh/_favicon/?pageUrl=https%3A%2F%2Fgithub.com%2Fx&size=32',
  'con extId real usa el endpoint _favicon (método del bookmark)',
);
assert.match(F('https://github.com/x', ''), /google\.com\/s2\/favicons\?domain=github\.com/, 'sin extId, s2 por hostname');
assert.match(F('https://github.com/x', 'unknown'), /s2\/favicons/, "extId 'unknown' no cuenta");
assert.equal(F('', 'abc'), '', 'sin url, sin favicon');

// --- Item 3: flyout de bookmarks, alineado de filas ---
assert.match(css, /\.home-bm-row > img,\.home-bm-row > \.au-icon \{ flex:0 0 auto; \}/, 'íconos de la fila no se estiran');
assert.match(css, /\.home-bm-row > span:not\(\.au-icon\) \{ flex:1/, 'el título (span sin clase) ocupa el resto');
assert.doesNotMatch(css, /\.home-bm-row-folder > span:last-child \{ margin-left:auto/, 'se quita el selector frágil que empujaba el título');

console.log('HOME_FAVICONS_FLYOUT_OK');
