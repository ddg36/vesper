import assert from 'node:assert/strict';
import { nativeCacheNotices } from '../../pi/aurora-cache-notices.ts';

const assistant1 = { role: 'assistant' };
const assistant2 = { role: 'assistant' };
const entries = [
  { id: 'a1', type: 'message', message: assistant1 },
  { id: 'compact', type: 'compaction', usage: {
    input: 100, output: 20, cacheRead: 30, cacheWrite: 10, cost: { total: 0.02 },
  } },
  { id: 'a2', type: 'message', message: assistant2 },
];
const collect = () => new Map([
  [assistant1, { missedTokens: 19_999, missedCost: 0.2, idleMs: 1, modelChanged: false }],
  [assistant2, { missedTokens: 25_000, missedCost: 0.05, idleMs: 360_000, modelChanged: true }],
]);
const result = nativeCacheNotices(entries, {}, collect);
assert.equal(result.lastAssistantEntryId, 'a2');
assert.equal(result.notices.length, 3);
assert.equal(result.notices[0].entryId, 'a1');
assert.equal(result.notices[1].tokens, 160);
assert.equal(result.notices[2].modelChanged, true);
console.log('PI_NATIVE_CACHE_NOTICES_OK');
