// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/canvas/kinds.test.ts
import assert from 'node:assert/strict';
import { boardOf, fit, toWorld, zoomAt } from './board.ts';
import { numberColumns, parseCsv, slidesOf } from './kinds.ts';

const rows = parseCsv('tea,tins,note\r\n"Night Jasmine",12,"soft, floral"\nEmber Oolong,9,"say ""hi"""\n\n"Mint\nleaf",4,\n');
assert.deepEqual(rows, [
  ['tea', 'tins', 'note'],
  ['Night Jasmine', '12', 'soft, floral'],
  ['Ember Oolong', '9', 'say "hi"'],
  ['Mint\nleaf', '4', ''],
]);
assert.deepEqual(numberColumns(rows), [1]);
assert.deepEqual(numberColumns([['a']]), []);

assert.deepEqual(slidesOf('# One\ntext\n---\n# Two\n\n  ---  \n\n# Three\n---\n'), ['# One\ntext', '# Two', '# Three']);

// Zooming keeps the world point under the pointer where it was.
const cam = { x: 100, y: 50, zoom: 1 };
const before = toWorld(cam, 400, 300);
const zoomed = zoomAt(cam, 2, 400, 300);
const after = toWorld(zoomed, 400, 300);
assert.equal(zoomed.zoom, 2);
assert.ok(Math.abs(before.x - after.x) < 1e-9 && Math.abs(before.y - after.y) < 1e-9);
assert.equal(zoomAt(cam, 100, 0, 0).zoom, 2.5, 'zoom is clamped');

// Fitting centers everything inside the room with the margin.
const f = fit([{ x: 0, y: 0, w: 1000, h: 500 }, { x: 1200, y: 0, w: 400, h: 500 }], { w: 880, h: 400 }, 40);
assert.equal(f.zoom, 0.5);
assert.deepEqual([f.x, f.y], [40, 75]);
// A first board: page, variants to its right with arrows, notes and images below, nothing overlapping.
const board = boardOf({ title: 'p', doc: '' }, [{ id: 'a', label: 'A', note: '', doc: '' }, { id: 'b', label: 'B', note: '', doc: '' }],
  [{ id: 'n', text: 'x', by: 'Pi' }], [{ title: 'i', url: 'data:' }]);
assert.deepEqual(board.arrows, [{ from: 'page', to: 'variant-a' }, { from: 'page', to: 'variant-b' }]);
const overlap = (a: any, b: any) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
board.frames.forEach((f, i) => board.frames.slice(i + 1).forEach(g => assert.ok(!overlap(f, g), `${f.id} overlaps ${g.id}`)));
assert.equal(board.frames.length, 5);
console.log('kinds + board ok');
