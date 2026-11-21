// Run: node --experimental-strip-types ui/src/modules/music/scripts/queue.test.ts
import assert from 'node:assert/strict';
import { clock, matches, nextInQueue, nextIndex, previousInQueue, previousIndex } from './queue.ts';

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
const list = [{ folder: 'A' }, { folder: 'B' }, { folder: 'B' }, { folder: 'C' }];
assert.equal(nextInQueue(list, 2, 'all', false, true), 1, 'only this folder + repeat all: back to the first track of that folder');
assert.equal(nextInQueue(list, 1, 'off', false, true), 2);
assert.equal(nextInQueue(list, 2, 'off', false, true), null, 'only this folder, no repeat: it ends with the folder');
for (let i = 0; i < 20; i++) assert.equal(nextInQueue(list, 1, 'off', true, true), 2, 'shuffle keeps to the folder');
assert.equal(previousInQueue(list, 1, true), 1, 'the folder starts there');
assert.equal(nextInQueue(list, 2, 'all', false), 3, 'without it, the whole queue');
assert.equal(nextInQueue(list, 3, 'off', false), null);
console.log('queue: ok');
