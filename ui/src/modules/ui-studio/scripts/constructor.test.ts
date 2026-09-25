import assert from 'node:assert/strict';
import { align, distribute, reorder, snap, toCode, newBlock, type Block } from './constructor.ts';

const boxes = { a: { x: 10, y: 0, w: 20, h: 10 }, b: { x: 50, y: 30, w: 40, h: 10 }, c: { x: 100, y: 5, w: 10, h: 30 } };
assert.deepEqual(align(boxes, ['a', 'b'], 'left'), { a: { x: 10, y: 0 }, b: { x: 10, y: 30 } });
assert.deepEqual(align(boxes, ['a', 'b'], 'right'), { a: { x: 70, y: 0 }, b: { x: 50, y: 30 } });
assert.deepEqual(align(boxes, ['a', 'c'], 'vcenter'), { a: { x: 10, y: 13 }, c: { x: 100, y: 3 } });

const spread = distribute(boxes, ['c', 'a', 'b'], 'h');
assert.equal(spread.a.x, 10, 'the first stays');
assert.equal(spread.c.x, 100, 'the last stays');
assert.equal(spread.b.x, 45, 'even gaps: (110 - 10 - 70) / 2 = 15 → 10 + 20 + 15');
assert.deepEqual(distribute(boxes, ['a', 'b'], 'h'), {}, 'needs three');

const list = ['1', '2', '3', '4'].map(id => ({ ...newBlock('button', 0, 0), id })) as Block[];
const ids = (l: Block[]) => l.map(b => b.id).join('');
assert.equal(ids(reorder(list, ['2'], 'front')), '1342');
assert.equal(ids(reorder(list, ['3'], 'back')), '3124');
assert.equal(ids(reorder(list, ['2'], 'forward')), '1324');
assert.equal(ids(reorder(list, ['1'], 'backward')), '1234', 'already at the back');

assert.deepEqual(snap(13, 22, []), { x: 16, y: 24 }, 'grid');
assert.deepEqual(snap(98, 3, [{ x: 100, y: 0, w: 50, h: 50 }]), { x: 100, y: 0 }, "a frame's edge wins when close");

const code = toCode([newBlock('frame', 0, 0), { ...newBlock('button', 8, 16), props: { text: 'Go', variant: 'primary', disabled: false } }]);
assert.ok(code.includes('<Button variant="primary"') && code.includes('>Go</Button>'), code);
assert.ok(!code.includes('Frame'), 'frames are a reference, not exported');
const typo = toCode([{ ...newBlock('typography', 0, 0), props: { text: 'Hi', tone: 'large' } }, { ...newBlock('layout', 0, 0), props: { direction: 'row', gap: 3, items: 2 } }]);
assert.ok(typo.includes('<TypographyLarge style') && typo.includes('<Row gap={3}') && !typo.includes('tone='), typo);
console.log('constructor: ok');
