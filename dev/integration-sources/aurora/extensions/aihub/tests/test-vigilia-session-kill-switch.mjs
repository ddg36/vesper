import assert from 'node:assert/strict';
import fs from 'node:fs';

const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const boot = fs.readFileSync('extensions/aihub/content-scripts/vigilia/arranque.js', 'utf8');

assert.match(bg, /function _auroraMarkSessionStopped[\s\S]{0,450}_auroraBumpSessionEpoch/,
  'el stop debe incrementar el epoch de sesión antes de cancelar trabajo');
assert.match(bg, /async function _auroraStopSession[\s\S]{0,650}_auroraMarkSessionStopped/,
  'el kill-switch debe invalidar la sesión al comienzo');
assert.match(bg, /async function _auroraStopSession[\s\S]{0,2600}_vigiliaExecutions[\s\S]{0,800}controller\.abort/,
  'debe abortar ejecuciones Vigilia');
assert.match(bg, /async function _auroraStopSession[\s\S]{0,3200}_cloudAskRuns[\s\S]{0,650}controller\.abort/,
  'debe abortar Ask CDP');
assert.match(bg, /async function _auroraStopSession[\s\S]{0,4200}_vigiliaCdpWatchers[\s\S]{0,650}_vigiliaStopCdpWatch/,
  'debe detener watchers CDP');
assert.match(bg, /async function _auroraStopSession[\s\S]{0,5200}op: 'stop'[\s\S]{0,900}AuroraCdpDeliver\.soltar/,
  'debe distinguir stop de generación y liberar el lease CDP');
assert.match(bg, /if \(!_auroraRunAlive\(run\)\) return \{ ok: false, kind: 'cancelled', error: 'aurora_session_stopped' \}/,
  'una ejecución vieja no puede entregar tras cambio de epoch');
assert.match(bg, /onProgress: detail => \{[\s\S]{0,220}if \(!_auroraRunAlive\(run\)\) return/,
  'un Ask viejo no puede publicar progreso después del stop');
assert.match(bg, /if \(_auroraSessionStopped\(endpoint \|\| \{\}\)\)[\s\S]{0,140}aurora_session_stopped/,
  'el heartbeat no debe resucitar automáticamente una sesión detenida');
assert.match(boot, /AURORA_VIGILIA_STOP_REQUEST[\s\S]{0,1800}AURORA_SESSION_STOP_CDP/,
  'el kill-switch persistente debe seguir disponible como API separada');
assert.match(boot, /AURORA_VIGILIA_STOP_TURN_REQUEST[\s\S]{0,1800}AURORA_TURN_STOP_CDP/,
  'el control visible debe usar stop efímero por turno');
assert.match(bg, /async function _auroraStopTurn/,
  'stop de turno y stop persistente deben ser operaciones distintas');

console.log('VIGILIA_SESSION_KILL_SWITCH_OK');
