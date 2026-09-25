import assert from 'node:assert/strict';
import fs from 'node:fs';

const heartbeat = fs.readFileSync('extensions/aihub/content-scripts/relay/endpoint-heartbeat-isolated.js', 'utf8');
const registry = fs.readFileSync('extensions/aihub/background/endpoint-registry.js', 'utf8');
assert.doesNotMatch(heartbeat, /setInterval\(/, 'endpoint registration must not poll while idle');
assert.doesNotMatch(heartbeat, /visibilitychange/, 'visibility changes must not cause registry writes');
assert.match(heartbeat, /heartbeat\(intento === 0 \? 'boot' : 'boot_retry'\)/,
  'endpoint should register at boot');
// El reintento SÓLO mientras falta channelId (bind lento en SPAs pesadas), y
// acotado — no es un poll: una vez registrado el modo event-driven toma la posta.
assert.match(heartbeat, /!snapshot\?\.context\?\.channelId && intento < 10[\s\S]{0,120}setTimeout\(\(\) => bootHeartbeat\(intento \+ 1\)/,
  'boot heartbeat retries only until the embedded pane bind lands');
assert.match(heartbeat, /VESPER_ENDPOINT_HEARTBEAT_REQUEST/, 'background may explicitly refresh identity');
assert.doesNotMatch(registry, /HEARTBEAT_TTL_MS|heartbeat_timeout/,
  'live tabs must not expire just because no polling heartbeat was sent');
assert.doesNotMatch(registry, /function list\(\)[\s\S]{0,180}cleanup\(\); await save\(\)/,
  'read-only endpoint listing must not write the registry unconditionally');
console.log('ENDPOINT_EVENT_DRIVEN_OK');
