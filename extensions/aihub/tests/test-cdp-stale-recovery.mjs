import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const deliver = readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const background = readFileSync('extensions/aihub/background.js', 'utf8');
const bridge = readFileSync('extensions/aihub/vesper-bridge.js', 'utf8');

assert.match(deliver, /provider_health:/, 'CDP provider health op missing');
assert.match(deliver, /cooldownNotice/, 'cooldown notice is not sampled');
assert.match(deliver, /staleCandidate: p\?\.id === 'chatgpt'/,
  'stale detection is not restricted to ChatGPT');
assert.match(deliver, /!sendControl && !generating/,
  'stale detection must require an unavailable send control and idle provider');

assert.match(background, /_VIGILIA_STALE_HEALTH_INTERVAL_MS = 5000/,
  'health sampling is not throttled');
assert.match(background, /_VIGILIA_STALE_RECOVERY_COOLDOWN_MS = 120000/,
  'recovery cooldown is missing');
assert.match(background, /op: 'provider_health'/,
  'watcher does not request provider health through CDP');
assert.match(background, /VESPER_CLOUD_STALE_RECOVERY/,
  'background does not request pane recovery');

assert.match(bridge, /VESPER_CLOUD_STALE_RECOVERY/,
  'bridge does not handle stale recovery');
assert.match(bridge, /iframe\.src = 'about:blank'/,
  'recovery does not clear the stale document');
assert.match(bridge, /iframe\.src = targetUrl/,
  'recovery does not restore the exact conversation URL');
assert.match(bridge, /vesperStaleRecoveryCount/,
  'recovery loop guard is missing');
assert.doesNotMatch(bridge, /browsingData\.remove|cookies\.remove/,
  'recovery must not delete authentication cookies');

console.log('CDP_STALE_RECOVERY_OK');
