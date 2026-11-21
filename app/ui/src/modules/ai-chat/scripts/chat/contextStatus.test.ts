import assert from 'node:assert/strict';
import { contextSnapshot } from './contextStatus.ts';

assert.deepEqual(contextSnapshot(32000, 128000), {
  used: 32000, capacity: 128000, remaining: 96000, percent: 25,
});
assert.deepEqual(contextSnapshot(0, 128000), {
  used: null, capacity: 128000, remaining: null, percent: null,
}, 'no completed usage must not report a false 0%');
assert.deepEqual(contextSnapshot(12000, undefined), {
  used: 12000, capacity: null, remaining: null, percent: null,
}, 'window metadata is sometimes unavailable on local and API models');
assert.deepEqual(contextSnapshot(150000, 128000), {
  used: 150000, capacity: 128000, remaining: 0, percent: 117,
}, 'over-limit usage is not silently clamped in the details');
assert.equal(contextSnapshot(NaN, -1).remaining, null);
console.log('context status ok');
