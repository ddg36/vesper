import assert from 'node:assert/strict';
import fs from 'node:fs';

const manifest = JSON.parse(fs.readFileSync('extensions/aihub/manifest.json', 'utf8'));
const popup = fs.readFileSync('extensions/aihub/popup.html', 'utf8');
const script = fs.readFileSync('extensions/aihub/popup.js', 'utf8');

assert.equal(manifest.action?.default_popup, 'popup.html',
  'el icono de Aurora debe abrir el popup de acciones');
assert.match(popup, />Recargar extensión</,
  'el popup debe mostrar el botón de recarga');
assert.match(popup, />Abrir Aurora</,
  'el popup debe conservar una entrada para abrir Aurora');
assert.match(script, /chrome\.runtime\.reload\(\)/,
  'el botón de recarga debe reiniciar el service worker');
assert.match(script, /chrome\.sidePanel\.open\(/,
  'el popup debe poder abrir el side panel');

console.log('AURORA_POPUP_RELOAD_OK');
