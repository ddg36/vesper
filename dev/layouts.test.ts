import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { listLayouts, readLayout, saveLayout } from './layouts.ts';

const root = mkdtempSync(resolve(tmpdir(), 'layouts-'));
const doc = { v: 1, blocks: [
  { id: 'f', kind: 'frame', type: 'frame', x: 0, y: 0, w: 375, h: 812, props: { label: 'Phone' } },
  { id: 'r', kind: 'block', type: 'layout', x: 10, y: 20, props: { direction: 'row' }, children: [{ id: 'b', kind: 'block', type: 'button', x: 0, y: 0, props: { text: 'Go' } }] },
] };

assert.equal(saveLayout(root, 'sign-in', doc).ok, true);
assert.deepEqual(listLayouts(root), ['sign-in']);
assert.deepEqual(readLayout(root, 'sign-in'), doc, 'what was saved opens again, nested blocks included');
assert.ok(readFileSync(resolve(root, 'sign-in', 'demo.tsx'), 'utf8').includes("import layout from './layout.json'"), 'a demo that draws it');

writeFileSync(resolve(root, 'sign-in', 'demo.tsx'), '// mine\n');
assert.equal(saveLayout(root, 'sign-in', { ...doc, blocks: [] }).ok, true);
assert.equal(readFileSync(resolve(root, 'sign-in', 'demo.tsx'), 'utf8'), '// mine\n', 'a demo someone wrote is never overwritten');
assert.deepEqual(readLayout(root, 'sign-in'), { ...doc, blocks: [] }, 'the design itself is replaced');

for (const bad of ['../evil', 'Sign In', '', 'a/b', '.hidden', 'x'.repeat(65)]) {
  assert.equal(saveLayout(root, bad, doc).ok, false, `name "${bad}" is refused`);
}
assert.equal(existsSync(resolve(root, '..', 'evil')), false, 'nothing written outside the folder');
assert.equal(saveLayout(root, 'ok-name', { v: 2, blocks: [] }).ok, false, 'a version it does not know');
assert.equal(saveLayout(root, 'ok-name', { v: 1, blocks: [{ id: 1 }] }).ok, false, 'a block without its shape');
assert.equal(saveLayout(root, 'ok-name', { v: 1, blocks: [{ ...doc.blocks[1], children: [{ nope: true }] }] }).ok, false, 'nested blocks are checked too');
assert.throws(() => readLayout(root, '../etc'), /not found/);
rmSync(root, { recursive: true });
console.log('layouts: ok');
