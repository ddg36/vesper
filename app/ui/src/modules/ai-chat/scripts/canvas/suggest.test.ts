// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/canvas/suggest.test.ts
import assert from 'node:assert/strict';
import { applyChanges, changesOf, diffText, leaveChange, takeChange } from './suggest.ts';

const current = 'a\nb\nc\nd\ne';
const proposed = 'a\nB\nc\nd\nE\nf';
const changes = changesOf(current, proposed);
assert.equal(changes.length, 2);
assert.deepEqual([changes[0].from, changes[0].to, changes[0].removed, changes[0].added], [2, 2, ['b'], ['B']]);
assert.deepEqual([changes[1].from, changes[1].to, changes[1].removed, changes[1].added], [5, 5, ['e'], ['E', 'f']]);
assert.equal(applyChanges(current, proposed, new Set([0, 1])), proposed);
assert.equal(applyChanges(current, proposed, new Set()), current);

// Take the first: it lands in the file, the second still waits.
const afterTake = takeChange(current, proposed, 0);
assert.equal(afterTake, 'a\nB\nc\nd\ne');
assert.equal(changesOf(afterTake, proposed).length, 1);

// Leave the first: the proposal forgets it, the second still waits.
const smaller = leaveChange(current, proposed, 0);
assert.equal(smaller, 'a\nb\nc\nd\nE\nf');
assert.deepEqual(changesOf(current, smaller).map(c => c.added), [['E', 'f']]);

// A pure insertion reads as lines added before `from`.
const inserted = changesOf('a\nc', 'a\nb\nc');
assert.deepEqual([inserted[0].from, inserted[0].to, inserted[0].added], [2, 1, ['b']]);
assert.equal(diffText(changes[1]), '5 - e\n  + E\n  + f');
console.log('suggest ok');
