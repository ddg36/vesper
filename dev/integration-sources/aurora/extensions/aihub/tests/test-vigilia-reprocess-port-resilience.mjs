import assert from 'node:assert/strict';
import fs from 'node:fs';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const bridge = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/puente-isolated.js', 'utf8');
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
const steering = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/steering-isolated.js', 'utf8');

const start = background.indexOf("if (_vigiliaTipo === 'VIGILIA_REPROCESAR_CDP')");
const end = background.indexOf("if (_vigiliaTipo === 'VIGILIA_EJECUTAR')", start);
const replay = background.slice(start, end);
assert.ok(start >= 0 && end > start);
assert.match(replay, /const responderReplay = respuesta =>/,
  'el reproceso debe responder una sola vez por su puerto');
assert.match(replay, /\}\)\(\)\.catch\(error =>[\s\S]*replay_internal_error/,
  'una excepción no puede cerrar el puerto sin respuesta');
assert.doesNotMatch(replay.replace(/try \{ sendResponse\(respuesta\); return true; \}/, ''), /sendResponse\(/,
  'todas las salidas del reproceso deben pasar por el respondedor seguro');

assert.match(bridge, /const BRIDGE_VERSION = 3/);
assert.match(bridge, /__vigiliaPuenteIsolatedVersion[\s\S]*__vigiliaPuenteDispose/,
  'un puente anterior al reload debe desmontarse antes de reinstalarse');
assert.match(reinjector, /VIGILIA_BRIDGE_VERSION = 3/);
assert.match(reinjector, /isolated\.version[\s\S]*VIGILIA_ISOLATED, 'ISOLATED'/,
  'el reinjector debe reemplazar un puente obsoleto sin recargar DeepSeek');
assert.match(steering, /2026-09-08\.1-replay-nonblocking/,
  'el widget visible también debe reinstalar sus listeners tras el reload');
assert.match(steering, /previo && previo\.isConnected && previo !== host\) return false/,
  'ensure() no le arranca el host a otra generación (evita guerra de innerHTML / RAM)');
assert.match(steering, /const isReplay = payload\.action === 'reprocess_last_tool'/,
  'el reproceso debe tener estado propio');
assert.match(steering, /if \(isReplay\) setReplayPending\(true\);[\s\S]*else \{[\s\S]*waiting = true/,
  'reprocesar no debe inmovilizar todos los controles de Aurora Tools');
assert.match(steering, /const timeoutMs = isReplay \? 183000 : 60000/,
  'el HUD debe esperar el contrato de 180 s del puente y no perder su ACK a los 60 s');
assert.match(steering, /return completion/,
  'cada control debe cerrar su promesa también en timeout');
assert.match(steering, /await postWithAck\(\{ action: cmd\.action, nonce \}\)/,
  'los comandos escritos deben usar la promesa acotada, sin listeners huérfanos');

const startup = fs.readFileSync('extensions/aihub/content-scripts/vigilia/arranque.js', 'utf8');
assert.match(startup, /repairFeedbackDelivered: result\.repairFeedbackDelivered === true/,
  'el resultado visual debe distinguir una reparación de JSON');
assert.match(startup, /replayErrorDelivered: result\.replayErrorDelivered === true/,
  'el resultado visual debe distinguir un error entregado al proveedor');

console.log('VIGILIA_REPROCESS_PORT_RESILIENCE_OK');
