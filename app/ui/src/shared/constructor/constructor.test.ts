import assert from 'node:assert/strict';
import { addChild, align, cloneBlock, distribute, findBlock, mapBlocks, moveChild, newBlock, parentOf, removeBlocks, reorder, snap, toCode, type Block } from './constructor.ts';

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
const metas = {
  typography: { tag: (p: any) => (p.tone === 'large' ? 'TypographyLarge' : 'TypographyP'), drawnByTag: ['tone'] },
  layout: { tag: (p: any) => (p.direction === 'row' ? 'Row' : 'Stack'), drawnByTag: ['direction'] },
};
const typo = toCode([{ ...newBlock('typography', 0, 0), props: { text: 'Hi', tone: 'large' } }, { ...newBlock('layout', 0, 0), props: { direction: 'row', gap: 3 } }], metas);
assert.ok(typo.includes('<TypographyLarge style') && typo.includes('<Row gap={3}') && !typo.includes('tone='), typo);

// the tree: blocks inside blocks
const row = { ...newBlock('layout', 0, 0, { direction: 'row', gap: 2 }), id: 'row' };
const a = { ...newBlock('button', 0, 0, { text: 'A' }), id: 'a' };
const b = { ...newBlock('button', 0, 0, { text: 'B' }), id: 'b' };
let tree = addChild(addChild([row], 'row', a), 'row', b);
assert.deepEqual(tree[0].children!.map(c => c.id), ['a', 'b'], 'children keep their order');
assert.equal(findBlock(tree, 'b')?.props.text, 'B', 'found inside its container');
assert.equal(parentOf(tree, 'a')?.id, 'row');
assert.deepEqual(moveChild(tree, 'a', 1)[0].children!.map(c => c.id), ['b', 'a']);
assert.deepEqual(moveChild(tree, 'a', -1)[0].children!.map(c => c.id), ['a', 'b'], 'the first cannot go up');
assert.equal(findBlock(mapBlocks(tree, x => (x.id === 'b' ? { ...x, props: { ...x.props, text: 'Z' } } : x)), 'b')?.props.text, 'Z', 'edits reach nested blocks');
assert.equal(mapBlocks(tree, x => x)[0], tree[0], 'nothing changed: same objects');
assert.deepEqual(removeBlocks(tree, ['a'])[0].children!.map(c => c.id), ['b']);
const copy = cloneBlock(tree[0]);
assert.ok(copy.id !== 'row' && copy.children![0].id !== 'a' && copy.children![0].props.text === 'A', 'a copy has new ids all the way down');
const nested = toCode(tree, metas);
assert.ok(nested.includes('<Row gap={2} style') && nested.includes('<Button>A</Button>') && nested.includes('</Row>'), nested);
assert.ok(!/<Button[^>]*style/.test(nested), 'nested blocks flow inside their container: no absolute style');
console.log('constructor: ok');
