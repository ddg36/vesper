import assert from 'node:assert/strict';
import fs from 'node:fs';

const shell = fs.readFileSync('extensions/aihub/app.js', 'utf8');
const store = fs.readFileSync('ui/store.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

assert.doesNotMatch(shell, /NEWTAB_SESSION_KEY|sessionStorage\.getItem\(['\"]aurora:newtab-session-v1|sessionStorage\.setItem\(['\"]aurora:newtab-session-v1/,
  'el shell newtab no debe decidir fresh con sessionStorage');
assert.match(shell, /performance\.getEntriesByType\(['\"]navigation['\"]\)/,
  'el shell debe distinguir navegación nueva de reload sin storage del navegador');
assert.match(shell, /_navigationType === ['\"]navigate['\"]/,
  'sólo una navegación nueva puede pedir fresh=1');
assert.match(shell, /!_outerParams\.has\(['\"]tab['\"]\)/,
  'una newtab con tab explícita no debe resetearse a Inicio');
assert.match(shell, /!_outerParams\.has\(['\"]homeMode['\"]\)/,
  'una newtab de Home con módulo explícito no debe resetearse a Inicio');
assert.match(shell, /target\.searchParams\.set\(['\"]fresh['\"], _openHomeOnNextLoad \? ['\"]1['\"] : ['\"]0['\"]\)/,
  'el iframe debe recibir fresh=0 al recargar/restaurar');
assert.match(store, /surfaceKind === ['\"]newtab['\"] && params\.get\(['\"]fresh['\"]\) === ['\"]1['\"]/,
  'fresh=1 sigue siendo la única excepción deliberada a hidratar desde DB');
assert.match(store, /await getJSON\(`\/db\/ajustes\/\$\{DB_UI_KEY\}`\)/,
  'fresh=0 debe hidratar el estado desde la DB de Aurora');
assert.match(background, /Array\.isArray\(forceSurfaces\) \? forceSurfaces : null/,
  'an explicitly empty surface list must never fall back to a saved open snapshot');
assert.match(background, /if \(snapshot\?\.open === false\) return \{ ok: true, restored: false, reason: 'was_closed' \}/,
  'si Aurora estaba cerrada, el worker nuevo no debe reabrir superficies');

console.log('AURORA_NEWTAB_RELOAD_RESTORES_DB_STATE_OK');
