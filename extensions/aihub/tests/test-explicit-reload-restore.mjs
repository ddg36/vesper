import assert from 'node:assert/strict';
import fs from 'node:fs';

const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const popup = fs.readFileSync('extensions/aihub/popup.js', 'utf8');
const sidepanel = fs.readFileSync('extensions/aihub/sidepanel.js', 'utf8');

// background captura las superficies abiertas antes del reload explícito.
assert.match(bg, /async function _armExplicitReload\(\)/, 'debe existir _armExplicitReload');
assert.match(bg, /EXPLICIT_RELOAD_SETTING\}\`, \{\s*\n\s*method: 'PUT'/,
  'la intención de reload debe persistirse en ajustes de Vesper');
assert.match(bg, /async function _consumeExplicitReload\(\)/,
  'el worker nuevo debe consumir la intención durable');
assert.match(bg, /method: 'DELETE'/,
  'la intención de reload debe consumirse una sola vez');
assert.match(bg, /VESPER_ARM_EXPLICIT_RELOAD/,
  'popup/sidepanel deben poder preparar el reload por mensaje');

// El estado de superficies no puede usar Chrome Storage como fuente durable.
assert.doesNotMatch(bg, /WORKSPACE_SURFACE_LOCAL/,
  'workspace surface no debe tener espejo en chrome.storage');
assert.doesNotMatch(bg, /EXPLICIT_RELOAD_FLAG/,
  'reload explícito no debe usar flag de chrome.storage');
assert.doesNotMatch(bg, /VESPER_AUTH_LOCAL|chrome\.storage\.local\.get\(\[VESPER_AUTH/,
  'auth del reload no debe depender de chrome.storage');
// vesper: the token comes only from pairing, never from an endpoint that
// hands it to whoever asks.
assert.doesNotMatch(bg, /\/db\/usuarios\/activo/,
  'the worker must never fetch a token from the backend without pairing');
assert.match(bg, /chrome\.storage\.local\.get\(VESPER_TOKEN_KEY\)/,
  'the reloaded worker takes the paired token from chrome.storage.local');
assert.doesNotMatch(bg, /const usersResponse = await fetch\(`\$\{VESPER\}\/db\/usuarios\/list/,
  'el reload no debe enumerar perfiles para adivinar el dueño de la intención');
assert.doesNotMatch(sidepanel, /chrome\.storage/,
  'sidepanel no debe persistir estado de Vesper en chrome.storage');
assert.deepEqual([...new Set(popup.match(/chrome\.storage\.local\.\w+\(\{?\s*\[?\w+/g)?.map(m => m.split(/[(\[{\s]+/).pop()))], ['TOKEN_KEY'],
  'the popup stores only the paired token in chrome.storage');

// restoreWorkspaceSurface acepta una lista forzada que ignora open:false.
assert.match(bg, /restoreWorkspaceSurface\(reason = 'startup', forceSurfaces = null\)/,
  'debe aceptar forceSurfaces');
assert.match(bg, /if \(!surfaces\) \{\s*\n\s*if \(snapshot\?\.open === false\)/,
  'open:false sólo corta si no hay lista forzada');
assert.match(bg, /Array\.isArray\(flag\.surfaces\) && flag\.surfaces\.length\) \{\s*\n\s*return restoreWorkspaceSurface\('explicit_request', flag\.surfaces\)/,
  'la intención con superficies debe restaurar esa lista');

for (const [name, src] of [['popup', popup], ['sidepanel', sidepanel]]) {
  assert.match(src, /VESPER_ARM_EXPLICIT_RELOAD[\s\S]{0,300}chrome\.runtime\.reload\(\)/,
    `${name} debe persistir la intención antes de recargar`);
}

console.log('VESPER_EXPLICIT_RELOAD_RESTORE_OK');
