// Run: node --experimental-strip-types ui/src/modules/pdf/scripts/marks.test.ts
import assert from 'node:assert/strict';
import { markedRanges, pieces } from './marks.ts';

const page = 'The neuroplasticity lets\nthe brain grow.';
const ranges = markedRanges(page, 'The **neuroplasticity** lets the **brain** grow.');
assert.deepEqual(ranges.map(([a, b]) => page.slice(a, b)), ['neuroplasticity', 'brain']);
assert.deepEqual(markedRanges(page, 'The **brain** is different.'), [], 'a changed text marks nothing');
assert.deepEqual(markedRanges('a b', '** a** b').map(([a, b]) => 'a b'.slice(a, b)), ['a'], 'a mark before a space opens on the word');
assert.deepEqual(pieces('lets the brain', 20, [[29, 34]]), [{ text: 'lets the ', marked: false }, { text: 'brain', marked: true }]);
assert.deepEqual(pieces('grow.', 35, [[29, 34]]), [{ text: 'grow.', marked: false }]);
console.log('marks: ok');
