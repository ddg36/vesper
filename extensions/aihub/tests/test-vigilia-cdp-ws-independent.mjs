import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const start = source.indexOf('async function _vigiliaStartCdpWatch');
const end = source.indexOf('async function _vigiliaEnsureEndpointWatch', start);
const startWatch = source.slice(start, end);
const monitorStart = source.indexOf('async function _vigiliaMonitorCdp');
const monitorEnd = source.indexOf('async function _vigiliaStartCdpWatch', monitorStart);
const monitor = source.slice(monitorStart, monitorEnd);

assert.ok(start >= 0 && end > start);
assert.doesNotMatch(startWatch, /_vesperRuntimeHealthy\(\)/,
  'CDP Vigilia start must not depend on Vesper Chat websocket health');
assert.doesNotMatch(monitor, /_vesperRuntimeHealthy\(\)/,
  'an active CDP Vigilia cycle must not die because the auxiliary websocket reconnects');
assert.match(startWatch, /await _vesperRestoreSupervisorState\(\)/,
  'session stop/epoch state still has to be loaded before arming a cycle');
console.log('VIGILIA_CDP_WS_INDEPENDENT_OK');
