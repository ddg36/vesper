import assert from 'node:assert/strict';
import fs from 'node:fs';
const src = fs.readFileSync('extensions/aihub/content-scripts/relay/relay-core.js', 'utf8');
assert.match(src, /let ultimaFirmaHilo = ''/,
  'thread sync must remember the last committed conversation');
assert.match(src, /firmaHilo === ultimaFirmaHilo/,
  'unchanged turns must not republish a sync event');
assert.match(src, /mutations\.every\(esMutacionSoloComposer\)/,
  'composer-only mutations must be ignored');
const syncArea = src.slice(src.indexOf('let syncTimer = null'), src.indexOf('async function reanudarAskPendiente'));
assert.doesNotMatch(syncArea, /setInterval\(/,
  'idle relay thread sync must not poll generation continuously');
console.log('RELAY_IDLE_NO_COMPOSER_CHURN_OK');
