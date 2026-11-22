// Run: node --experimental-strip-types app/ui/src/modules/ai-chat/scripts/chat/virtualTranscript.test.ts
import assert from 'node:assert/strict';
import { estimatedRowHeight, rowOffsets, visibleRows } from './virtualTranscript.ts';

assert.deepEqual(rowOffsets([], 12), [0]);
assert.deepEqual(rowOffsets([100, 200, 50], 12), [0, 112, 324, 386]);
assert.deepEqual(visibleRows([0], 0, 300), { start: 0, end: 0, before: 0, after: 0 });
const offsets = rowOffsets(Array.from({ length: 1000 }, () => 100), 0);
assert.deepEqual(visibleRows(offsets, 0, 200, 0), { start: 0, end: 2, before: 0, after: 99800 });
assert.deepEqual(visibleRows(offsets, 49950, 100, 0), { start: 499, end: 501, before: 49900, after: 49900 });
assert.deepEqual(visibleRows(offsets, 99900, 100, 0), { start: 999, end: 1000, before: 99900, after: 0 });
assert.deepEqual(visibleRows(offsets, 49950, 100, 200), { start: 497, end: 503, before: 49700, after: 49700 });
assert.ok(estimatedRowHeight({role:'assistant',content:'A'.repeat(2000)}) > estimatedRowHeight({role:'user',content:'Hi'}));
assert.ok(estimatedRowHeight({role:'assistant',content:[{type:'image',data:'abc'}]}) > 300);
console.log('virtual transcript geometry ok');
