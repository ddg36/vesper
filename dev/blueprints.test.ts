import assert from 'node:assert/strict';
import { applyEdits, carryBlueprint } from './blueprints.ts';

const file = 'ui/src/a.tsx';
const code = 'const a = <Button icon="send" />;\nconst b = 1;\n';

const ok = applyEdits(code, file, [
  { file, old: 'icon="send"', new: 'icon="play"' },
  { file: 'ui/other.tsx', old: 'x', new: 'y' },
]);
assert.deepEqual(ok.conflicts, []);
assert.equal(ok.code, 'const a = <Button icon="play" />;\nconst b = 1;\n', 'applied here, other files untouched');

assert.equal(applyEdits(code, file, [{ file, old: '$&', new: 'x' }]).conflicts.length, 1, 'missing text is a conflict');
assert.equal(applyEdits('x x', file, [{ file, old: 'x', new: 'y' }]).conflicts[0].includes('2 times'), true, 'ambiguous text is a conflict');
assert.equal(applyEdits('a', file, [{ file, old: 'a', new: '$&$&' }]).code, '$&$&', 'the new text is literal');

const carried = carryBlueprint(`import { h } from 'preact';\nimport { X } from './x';\nimport '/ui/y.css';\nconst z = import('../z.tsx');\nimport u from './u.svg?url';\n`, 'b1');
assert.ok(carried.includes("from 'preact'"), 'packages stay shared');
assert.ok(carried.includes("'./x?bp=b1'") && carried.includes("'/ui/y.css?bp=b1'") && carried.includes("'../z.tsx?bp=b1'"));
assert.ok(carried.includes("'./u.svg?url&bp=b1'"), 'an existing query keeps its own');
console.log('blueprints: ok');
