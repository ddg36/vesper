import assert from 'node:assert/strict';
import fs from 'node:fs';
const bg=fs.readFileSync('extensions/aihub/background.js','utf8');
assert.match(bg,/function _vigiliaEnsureEndpointWatch[\s\S]{0,400}generation_cycle_required/);
const heartbeatStart = bg.indexOf("if (msg.type === 'AURORA_ENDPOINT_HEARTBEAT'");
const heartbeatBlock = bg.slice(heartbeatStart, heartbeatStart + 900);
assert.ok(heartbeatStart >= 0, 'debe existir el handler de heartbeat');
assert.doesNotMatch(heartbeatBlock, /_vigiliaEnsureEndpointWatch\(/,
  'un heartbeat pasivo no debe abrir CDP');
assert.doesNotMatch(bg,/EXT_ACK[\s\S]{0,1200}_vigiliaPromoteRegisteredEndpoints\('ext_ack'\)/,
  'un ACK del servidor no debe promover tabs idle');
assert.match(bg,/function _vigiliaStartCdpWatch[\s\S]{0,260}msg\?\.activation[\s\S]{0,120}generation_start/,
  'el watcher debe exigir el borde de generación');
assert.match(bg,/function _vigiliaStartCdpWatch[\s\S]{0,2200}_vigiliaWatchParaOwner\(owner\)[\s\S]{0,1200}_vigiliaCdpSnapshot\(owner\)/);
const startWatch = bg.slice(
  bg.indexOf('async function _vigiliaStartCdpWatch'),
  bg.indexOf('async function _vigiliaArmReplayContinuation'),
);
const snapshotPos = startWatch.indexOf('const probe = await _vigiliaCdpSnapshot(owner)');
const racedDedupePos = startWatch.indexOf('const racedExisting = _vigiliaWatchParaOwner(owner)', snapshotPos);
const publishPos = startWatch.indexOf('_vigiliaCdpWatchers.set(key, watch)', racedDedupePos);
assert.ok(snapshotPos >= 0 && racedDedupePos > snapshotPos && publishPos > racedDedupePos,
  'concurrent generation triggers must dedupe again after the async snapshot race');

const monitorStart = bg.indexOf('async function _vigiliaMonitorCdp');
const monitorEnd = bg.indexOf('async function _vigiliaStartCdpWatch', monitorStart);
const monitor = bg.slice(monitorStart, monitorEnd);
assert.doesNotMatch(monitor, /_auroraRuntimeHealthy\(\)/,
  'an active generation cycle must not die when the auxiliary websocket reconnects');
assert.match(monitor,/generatingTrueReads >= 2\) generationSeen = true/,
  'generation must be confirmed twice from CDP snapshots');
assert.match(monitor,/FINALIZE_MAX_MS = 4500/,
  'cycle shutdown must allow final response materialization');
assert.match(bg,/else if \(watch\.persistent\s*&&\s*!watch\.cycleScoped\)[\s\S]{0,1100}watch\.baseline\s*=[\s\S]{0,1100}continue;/);
assert.match(bg,/else if \(watch\.cycleScoped\)[\s\S]{0,2200}FINALIZE_MAX_MS[\s\S]{0,1700}break;/);
assert.match(bg,/function _vigiliaStopAllCdpWatchers[\s\S]{0,350}_vigiliaStopCdpWatch/);
assert.match(bg,/AURORA_ENDPOINT_RELEASE[\s\S]{0,350}_vigiliaStopWatchForEndpoint/);
assert.match(bg,/function _cancelVigiliaTab[\s\S]{0,850}_vigiliaStopCdpWatch/);
assert.match(bg, /function _vigiliaStopWatchForEndpoint[\s\S]{0,900}watch\.owner\?\.channelId[\s\S]{0,500}_vigiliaStopCdpWatch/,
  'embedded endpoint release must match channelId directly instead of conflating it with paneId');
// El supervisor no debe cerrar el turno devolviendo el JSON de la tool: snap y
// read son lecturas en instantes distintos, la igualdad exacta fallaba.
const supervisor = fs.readFileSync('extensions/aihub/background/cloud-ask-supervisor.js', 'utf8');
assert.match(supervisor,
  /const candidateIsTool = async read =>[\s\S]{0,1200}a === b \|\| a\.includes\(b\) \|\| b\.includes\(a\)/,
  'candidateIsTool debe aceptar el mismo turno aunque snap y read difieran en whitespace/streaming');
assert.doesNotMatch(supervisor,
  /const same = String\(snap\.text \|\| ''\)\.trim\(\) === String\(read\.texto \|\| ''\)\.trim\(\)/,
  'la comparación exacta snap===read quedó descartada');

// El progreso agéntico sin windowId (ejecutor de pane cloud) no debe filtrarse.
const bridgeSrc = fs.readFileSync('extensions/aihub/aurora-bridge.js', 'utf8');
assert.match(bridgeSrc,
  /AURORA_AGENTIC_PROGRESS[\s\S]{0,400}rawWindowId == null \? null : Number\(rawWindowId\)/,
  'windowId ausente no debe coercerse a 0 y descartar el progreso del ejecutor cloud');

console.log('VIGILIA_CDP_SUPERVISOR_OK');
