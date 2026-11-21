import assert from 'node:assert/strict';
import fs from 'node:fs';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const relay = fs.readFileSync('extensions/aihub/content-scripts/relay/relay-core.js', 'utf8');

const start = background.indexOf("if (msg.type === 'AURORA_CLOUD_ASK_CDP')");
const end = background.indexOf("if (msg.type === 'AURORA_CLOUD_ASK_CDP_ACK')", start);
assert.ok(start >= 0 && end > start, 'cloud CDP handler must exist');
const handler = background.slice(start, end);

assert.match(handler, /recovered\?\.completed === true && recovered\.result/,
  'completed requestId must reuse its stored result');
assert.match(handler, /const active = _cloudAskRuns\.get\(requestId\)/,
  'active requestId must be joined before starting another run');
assert.match(handler, /joined: true/,
  'duplicate active request must join the existing promise');
assert.doesNotMatch(handler, /previous\?\.controller\?\.abort/,
  'same requestId must not supersede its active run');

assert.match(relay, /ask_duplicate_active/,
  'legacy relay must reject duplicate active requestId');
assert.match(relay, /ask_duplicate_queued/,
  'legacy relay must reject duplicate queued requestId');
assert.match(relay, /colaAsks\.some\(item => String\(item\?\.requestId/,
  'legacy queue must check requestId before enqueue');

console.log('CLOUD_MESSAGE_IDEMPOTENCY_OK');
