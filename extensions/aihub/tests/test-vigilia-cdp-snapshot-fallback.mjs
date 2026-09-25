import fs from 'node:fs';
import assert from 'node:assert/strict';

const bg = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const start = bg.indexOf('async function _vigiliaCdpSnapshot(owner)');
const end = bg.indexOf('async function _vigiliaMonitorCdp', start);
assert.ok(start >= 0 && end > start, 'snapshot helper must exist');
const helper = bg.slice(start, end);

assert.match(helper, /op:\s*'tool_snapshot'/,
  'automatic detection must inspect the current CDP snapshot');
assert.doesNotMatch(helper, /op:\s*'search_tool_last'/,
  'automatic detection must never search historical turns');
assert.doesNotMatch(helper, /fallback:\s*'search_tool_last'/,
  'historical replay must remain manual-only');

console.log('VIGILIA_CDP_SNAPSHOT_POLICY_OK');
