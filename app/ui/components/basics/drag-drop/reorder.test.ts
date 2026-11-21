import assert from 'node:assert/strict';
import { accepts, moved, nearest } from './reorder.ts';

const png = { name: 'Seraphina.PNG', type: 'image/png' };
const json = { name: 'card.json', type: 'application/json' };
assert.ok(accepts('', png), 'empty takes all');
assert.ok(accepts('image/png,.json', png) && accepts('image/png,.json', json));
assert.ok(accepts('image/*', png) && !accepts('image/*', json), 'a family of types');
assert.ok(accepts('.png', png), 'extensions ignore case');
assert.ok(!accepts('.txt, text/plain', json));

const column = [0, 1, 2].map(i => ({ left: 0, top: i * 40, width: 200, height: 36 }));
assert.equal(nearest(column, 100, 5), 0);
assert.equal(nearest(column, 100, 70), 1, 'centers at 18, 58, 98: nearer the second');
assert.equal(nearest(column, 100, 80), 2, 'past halfway to the third: the third');
const grid = [0, 1, 2, 3].map(i => ({ left: (i % 2) * 100, top: Math.floor(i / 2) * 100, width: 90, height: 90 }));
assert.equal(nearest(grid, 140, 150), 3, 'a grid: nearest center in both axes');
assert.equal(nearest([], 0, 0), -1);

assert.deepEqual(moved(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
assert.deepEqual(moved(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
assert.deepEqual(moved(['a', 'b'], 0, 5), ['a', 'b'], 'out of range: unchanged');
