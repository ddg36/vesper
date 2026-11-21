import fs from 'node:fs/promises';
import assert from 'node:assert/strict';

const [bridge, relay, manifest, reinjector] = await Promise.all([
  fs.readFile('extensions/aihub/aurora-bridge.js', 'utf8'),
  fs.readFile('extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8'),
  fs.readFile('extensions/aihub/manifest.json', 'utf8'),
  fs.readFile('extensions/aihub/background/relay-reinjector.js', 'utf8'),
]);

assert.match(bridge, /storage-access/, 'el iframe Cloud debe permitir Storage Access');
assert.match(relay, /document\.hasStorageAccess/);
assert.match(relay, /document\.requestStorageAccess/);
assert.match(relay, /globalThis\.top !== globalThis/, 'la petición debe existir sólo en iframe');
assert.match(relay, /Usar sesión abierta/);
assert.match(relay, /location\.reload\(\)/, 'tras conceder acceso se recarga sólo el iframe');
assert.doesNotMatch(relay, /chrome\.cookies/, 'no debe copiar cookies manualmente');
assert.doesNotMatch(manifest, /"cookies"/, 'no se añade permiso de cookies');
const adapterVersion = Number(relay.match(/id:\s*'chatgpt',\s*version:\s*(\d+)/)?.[1] || 0);
const reinjectVersion = Number(reinjector.match(/'chatgpt\.com':\s*(\d+)/)?.[1] || 0);
assert.equal(reinjectVersion, adapterVersion, 'el reinjector debe exigir la misma versión del relay ChatGPT');
console.log('CHATGPT_IFRAME_STORAGE_ACCESS_OK');
