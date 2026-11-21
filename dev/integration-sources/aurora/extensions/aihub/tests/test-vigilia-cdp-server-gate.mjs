import assert from 'node:assert/strict';
import fs from 'node:fs';

const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cycle = fs.readFileSync('extensions/aihub/content-scripts/vigilia/ciclo/ciclo.js', 'utf8');

// The websocket health predicate still exists for Aurora Chat/Cloud Ask, but
// Vigilia tool capture is a local CDP + HTTP path and must not be coupled to it.
assert.match(bg, /function _auroraRuntimeHealthy\(\)[\s\S]*WebSocket\.OPEN[\s\S]*EXT_WS_STALE_MS/);
assert.match(bg, /function _auroraRuntimeHealthy\(\)[\s\S]*_extWsAckGeneration !== _extWsGeneration/);

const start = bg.indexOf('async function _vigiliaStartCdpWatch');
const end = bg.indexOf('async function _vigiliaEnsureEndpointWatch', start);
assert.ok(start >= 0 && end > start);
const watch = bg.slice(start, end);
assert.doesNotMatch(watch, /_auroraRuntimeHealthy\(\)/,
  'an auxiliary websocket reconnect must not prevent CDP capture');
const restoreAt = watch.indexOf('_auroraRestoreSupervisorState()');
const snapshotAt = watch.indexOf('_vigiliaCdpSnapshot(owner)');
assert.ok(restoreAt >= 0 && snapshotAt > restoreAt,
  'session stop/epoch state must be restored before acquiring CDP');
assert.match(bg, /_auroraFetchLocal\('\/vigilia\/ejecutar'/,
  'tool execution must report backend HTTP availability through its own resilient local request');

const finish = cycle.indexOf('async function alTerminar');
const turn = cycle.indexOf('async function unaVuelta', finish);
assert.ok(finish >= 0 && turn > finish);
const finishBody = cycle.slice(finish, turn);
const offlineAt = finishBody.indexOf('cdp?.offline === true');
const fallbackAt = finishBody.indexOf('await unaVuelta(actual)');
assert.ok(offlineAt >= 0 && fallbackAt > offlineAt,
  'explicit Aurora offline must stop before any legacy DOM execution fallback');

console.log('VIGILIA_CDP_SERVER_GATE_OK');
