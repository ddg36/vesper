import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const background = fs.readFileSync(path.resolve(here, '..', 'background.js'), 'utf8');
const cdpDeliver = fs.readFileSync(path.resolve(here, '..', 'background', 'cdp-deliver.js'), 'utf8');
const relayReinjector = fs.readFileSync(path.resolve(here, '..', 'background', 'relay-reinjector.js'), 'utf8');

const deliveryFailure = background.match(/if \(!result\?\.deliveredByCdp\) \{([\s\S]*?)\n        \}/);
assert.ok(deliveryFailure, 'debe existir la rama de fallo de entrega CDP');
assert.match(deliveryFailure[1], /vigilia_cdp_delivery_failed/);
assert.match(deliveryFailure[1], /waitingAfterDelivery\s*=\s*true/);
assert.match(deliveryFailure[1], /continue;/);
assert.doesNotMatch(deliveryFailure[1], /\bbreak;/, 'un fallo de entrega no debe matar el watcher');

const feedbackFailure = background.match(/if \(!delivery\?\.ok\) \{([\s\S]*?)\n          \}/);
assert.ok(feedbackFailure, 'debe existir la rama de fallo de feedback CDP');
const feedbackStart = background.indexOf('const feedback = _vigiliaJsonRepairFeedback(hallazgo, snapshot);');
const persistentBranch = background.indexOf('} else if (watch.persistent && !watch.cycleScoped)', feedbackStart);
const feedbackSection = background.slice(feedbackStart, persistentBranch);
assert.match(feedbackSection, /vigilia_cdp_feedback_failed/);
assert.match(feedbackSection, /waitingAfterDelivery\s*=\s*true/);
assert.match(feedbackSection, /continue;/);
assert.doesNotMatch(feedbackSection, /\bbreak;/, 'un fallo de feedback no debe matar el watcher');
assert.equal((feedbackSection.match(/deliverFeedback\(/g) || []).length, 2, 'el feedback inválido debe tener un único reintento');
assert.doesNotMatch(background, /\.then\(\(\) => _vigiliaPromoteRegisteredEndpointsWithRetry\(/,
  'no debe existir promoción automática de endpoints idle');
assert.match(background, /async function _vigiliaRequestEndpointHeartbeats\(/, 'la API de refresh explícito puede conservarse');
assert.match(background, /const hadSavedWatchers = Array\.isArray\(state\.watchers\)/, 'el restore debe detectar checkpoints antiguos');
assert.doesNotMatch(background, /_auroraRecoveredWatchers\.set\(key, \{ \.\.\.watch/, 'el restore no debe rehidratar watchers CDP');
const snapshotStart = background.indexOf('async function _vigiliaCdpSnapshot');
const snapshotEnd = background.indexOf('function _vigiliaJsonRepairFeedback', snapshotStart);
const snapshotSource = background.slice(snapshotStart, snapshotEnd);
assert.doesNotMatch(snapshotSource, /op:\s*['"]search_tool_last['"]/, 'el snapshot automático no debe rescatar tools históricas');
assert.match(background, /let generationSeen = false/, 'el watcher debe exigir un ciclo de generación nuevo');
assert.match(background, /let lastGenerating = null/, 'el watcher debe sembrar el estado inicial sin ejecutarlo');
assert.match(background, /generatingTrueReads >= 2\) generationSeen = true/, 'dos lecturas CDP de generación deben armar el ciclo');
assert.match(background, /manual_replay_required/, 'el reproceso automático debe quedar bloqueado');
assert.match(background, /userInitiated !== true/, 'reprocesar debe exigir una acción explícita');
assert.match(background, /vigilia_direct_execute_blocked/, 'el canal directo de ejecución debe quedar bloqueado');
assert.match(background, /tool execution requires an active CDP generation cycle/, 'la ejecución debe exigir el ciclo CDP');
assert.match(background, /generationSeen = true/, 'generating=true debe armar el ciclo actual');
assert.match(background, /if \(!generationSeen\) \{/, 'un JSON histórico debe quedar sólo como baseline');
assert.match(background, /generationSeen = false;/, 'después de entregar feedback/tool se debe esperar otro ciclo');
assert.match(background, /AURORA_ENDPOINT_HEARTBEAT_REQUEST/, 'el refresh explícito de identidad sigue disponible');
assert.doesNotMatch(background, /_vigiliaRequestEndpointHeartbeats\('ext_ack'\)/, 'un ACK websocket no debe despertar tabs idle');
assert.doesNotMatch(background, /_vigiliaRequestEndpointHeartbeats\('worker_boot'\)/, 'un arranque del worker no debe reescribir el registro');
assert.match(background, /async function _vigiliaShowDebugIndicator\(/, 'debe existir el indicador CDP de ejecución');
assert.match(background, /async function _vigiliaShowCdpWatchIndicator\(/, 'debe existir el indicador CDP de captura');
assert.match(background, /op: 'debug_watch_indicator'/, 'el watcher debe pedir el borde de captura');
assert.match(cdpDeliver, /if \(esIndicador\) \{/, 'cdp-deliver debe resolver el op de indicador de captura');
assert.match(cdpDeliver, /INDICATOR_FRAME_ID = 'aurora-debug-frame'/, 'el indicador es un marco DOM con id estable');
assert.match(background, /async function _vigiliaClearDebugIndicator\(/, 'debe existir la limpieza del indicador de ejecución');
assert.match(background, /async function _vigiliaClearCdpWatchIndicator\(/, 'debe existir la limpieza del indicador de captura');
assert.match(background, /_vigiliaClearCdpWatchIndicator\(owner\)/, 'el finally debe apagar el indicador de captura');
assert.match(background, /_vigiliaDebugIndicatorRuns\.get\(sessionKey\) === indicatorRunId/, 'la limpieza debe respetar reemplazos/replays');
assert.match(background, /if \(run\.durableRecord\) await _auroraPersistSupervisorState\(\);/, 'finally debe persistir la liberación de la ejecución');
const wsCloseStart = background.indexOf('ws.onclose = () => {');
const wsCloseEnd = background.indexOf('ws.onerror = () => {', wsCloseStart);
const wsClose = background.slice(wsCloseStart, wsCloseEnd);
assert.doesNotMatch(wsClose, /_vigiliaStopAllCdpWatchers/,
  'una caída o autoreload del backend no debe equivaler a Detener turno');
assert.match(wsClose, /aurora_server_offline_watchers_preserved/,
  'la desconexión debe quedar diagnosticada sin destruir watchers CDP');
const explicitStopStart = background.indexOf('async function _auroraStopTurn');
const explicitStopEnd = background.indexOf('async function _auroraStopSession', explicitStopStart);
assert.match(background.slice(explicitStopStart, explicitStopEnd), /_vigiliaStopCdpWatch/,
  'Detener turno sí debe cancelar su watcher CDP');
assert.match(background, /\['captured', 'backend_started'\]\.includes\(phase\)/, 'la recuperación sólo debe aceptar fases activas');
assert.match(background, /result_ready.*restos de una ejecución ya terminada/s, 'la regresión debe documentar y filtrar result_ready');
assert.match(relayReinjector, /content-scripts\/relay\/endpoint-heartbeat-isolated\.js/, 'la reinyección debe incluir el heartbeat aislado');

console.log('VIGILIA_CDP_WATCH_RESILIENCE_OK');
