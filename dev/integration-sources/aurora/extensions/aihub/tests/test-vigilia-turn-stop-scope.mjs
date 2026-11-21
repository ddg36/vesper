import assert from 'node:assert/strict';
import fs from 'node:fs';

const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const boot = fs.readFileSync('extensions/aihub/content-scripts/vigilia/arranque.js', 'utf8');
const indicator = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/progreso-isolated.js', 'utf8');

const start = bg.indexOf('async function _auroraStopTurn');
const end = bg.indexOf('async function _auroraStopSession', start);
assert.ok(start >= 0 && end > start, 'debe existir un stop efímero separado del kill-switch persistente');
const body = bg.slice(start, end);
assert.match(body, /_auroraBumpSessionEpoch\(owner, reason\)/,
  'Stop de turno debe invalidar callbacks del turno actual inmediatamente');
assert.doesNotMatch(body, /_auroraMarkSessionStopped\(|_auroraStoppedSessions\.(?:set|delete)\(/,
  'Stop de turno no debe bloquear capturas futuras de esa página');
assert.match(body, /_vigiliaExecutions[\s\S]*controller\.abort/,
  'Stop de turno debe abortar tools en ejecución');
assert.match(body, /_cloudAskRuns[\s\S]*controller\.abort/,
  'Stop de turno debe abortar runs Cloud ligados a la misma página');
assert.match(body, /_vigiliaCdpWatchers[\s\S]*_vigiliaStopCdpWatch/,
  'Stop de turno debe cancelar el watcher de captura');
assert.match(body, /_vigiliaCancelBackend/,
  'Stop de turno debe cancelar requests backend que sigan vivos');
assert.doesNotMatch(body, /op:\s*'stop'/,
  'Stop debug no debe detener por fuerza la generación del proveedor');
assert.match(body, /AuroraCdpDeliver\?\.soltar\?\./,
  'Stop de turno debe soltar debugger/CDP en seco');
assert.match(bg, /if \(_vigiliaTipo === 'AURORA_TURN_STOP_CDP'\)/,
  'background debe exponer el stop efímero');
assert.match(boot, /AURORA_VIGILIA_STOP_TURN_REQUEST[\s\S]{0,1600}AURORA_TURN_STOP_CDP/,
  'el control de la página debe resolver identidad exacta antes de cancelar');
assert.match(boot, /AURORA_VIGILIA_STOP_TURN_ACK/,
  'el control debe recibir ACK del stop de turno');
assert.match(indicator, /AURORA_VIGILIA_STOP_TURN_REQUEST/);
assert.match(indicator, /requestId[\s\S]{0,260}AURORA_VIGILIA_STOP_TURN_REQUEST|AURORA_VIGILIA_STOP_TURN_REQUEST[\s\S]{0,260}requestId/,
  'Stop visual debe adjuntar el requestId activo para sobrevivir recargas del service worker');
assert.match(boot, /AURORA_TURN_STOP_CDP[\s\S]{0,220}requestId:\s*String\(data\.requestId/,
  'arranque debe reenviar el requestId exacto al background');
assert.match(bg, /_auroraStopTurn\(owner,[\s\S]{0,160}requestId \? \[requestId\]/,
  'background debe cancelar por requestId explícito aunque haya perdido el controller en memoria');
assert.match(indicator, /aria-label="Stop this turn"/);
assert.match(indicator, /if \(result\?\.ok\)[\s\S]{0,420}runs\.clear\(\)[\s\S]{0,220}turnIndicatorActive = false[\s\S]{0,120}render\(\)/,
  'un ACK exitoso debe cerrar también un pill local huérfano tras recargar el service worker');
assert.match(indicator, /document\.getElementById\(HOST_ID\)\?\.remove\(\);[\s\S]{0,420}delete document\.documentElement\.dataset\.auroraToolPhase/,
  'una reinyección debe retirar también los datasets huérfanos del control anterior');
assert.match(indicator, /OWNER_DATASET[\s\S]{0,900}dispose\(true\)/,
  'una generación vieja debe jubilar su reloj cuando otra instancia reclame el flotante');


assert.match(indicator, /STALE_EXECUTION_MS\s*=\s*16\s*\*\s*60\s*\*\s*1000/,
  'el pill debe tener un fail-safe local alineado con el timeout de ejecución');
assert.match(indicator, /vigilia_execution_timeout[\s\S]{0,400}requestId|requestId[\s\S]{0,400}vigilia_execution_timeout/,
  'una ejecución visual stale debe pedir Stop con su requestId en vez de quedar eterna');
assert.match(bg, /AbortSignal\.any\(\[controller\.signal, executionTimeout\]\)/,
  'el timeout debe estar ligado al fetch, no depender sólo de un setTimeout del service worker');

console.log('VIGILIA_TURN_STOP_SCOPE_OK');

const cdp = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
assert.match(cdp, /onDetach\.addListener\(\(source, reason\)/,
  'CDP debe observar el motivo real del detach nativo');
assert.match(cdp, /reason === 'canceled_by_user'[\s\S]{0,240}__auroraCdpUserDetach/,
  'Cancel del aviso nativo de Chrome debe notificarse al supervisor');
assert.match(bg, /__auroraCdpUserDetach = detail =>[\s\S]{0,1300}_auroraStopTurn\(owner, 'debugger_cancelled_by_user'\)/,
  'el Cancel nativo debe abortar el turno y no permitir reattach en el siguiente poll');
