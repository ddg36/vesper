// Run: node --experimental-strip-types ui/src/modules/music/scripts/queue.test.ts
import assert from 'node:assert/strict';
import { clock, matches, nextIndex, previousIndex } from './queue.ts';

assert.equal(nextIndex(0, 3, 'off', false), 1);
assert.equal(nextIndex(2, 3, 'off', false), null, 'the list ends');
assert.equal(nextIndex(2, 3, 'all', false), 0);
assert.equal(nextIndex(1, 3, 'one', true), 1);
for (let i = 0; i < 20; i++) assert.notEqual(nextIndex(1, 3, 'off', true), 1, 'shuffle never repeats the same track');
assert.equal(nextIndex(0, 3, 'off', true, () => 0.99), 2);
assert.equal(previousIndex(0, 3), 0);
assert.equal(clock(125), '2:05');
const t = { path: 'Queen/Opera/01.mp3', title: 'Bohemian Rhapsody', artist: 'Queen', album: 'A Night at the Opera' };
assert.ok(matches(t, 'queen rhapsody'));
assert.ok(!matches(t, 'beatles'));
console.log('queue: ok');
