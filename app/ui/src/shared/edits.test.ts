import assert from 'node:assert/strict';
import { applyEdits, toEdits } from './edits.ts';

const roundTrip = (a: string, b: string, why: string) => {
  const edits = toEdits('ui/x.tsx', a, b);
  const back = applyEdits(a, 'ui/x.tsx', edits);
  assert.deepEqual(back.conflicts, [], `${why}: no conflicts`);
  assert.equal(back.code, b, `${why}: applying the edits gives the edited file`);
  return edits;
};

const file = ['import { h } from "preact";', '', 'export function A() {', '  return <div>', '    <span>a</span>', '  </div>;', '}', ''].join('\n');

const one = roundTrip(file, file.replace('<span>a</span>', '<span>b</span>'), 'one changed line');
assert.equal(one.length, 1);
assert.equal(one[0].old, '    <span>a</span>', 'a unique line needs no context');

const brace = ['{', '  x: 1,', '}', '{', '  x: 1,', '}'].join('\n');
const twin = roundTrip(brace, brace.replace(/x: 1,\n}$/, 'x: 2,\n}'), 'a line that appears twice');
assert.ok(twin[0].old.split('\n').length > 1, 'context grows until the old text is unique');

roundTrip(file, file.replace('export function A() {\n', 'export function A() {\n  const n = 1;\n'), 'an inserted line');
roundTrip(file, file.replace('  </div>;\n', ''), 'a deleted line');
roundTrip(file, `// top\n${file}`, 'at the very top');
roundTrip(file, `${file}// end\n`, 'at the very end');
roundTrip(file, file.replace('import', 'import').replace('a</span>', 'z</span>').replace('}\n', '}\n\nexport const B = 1;\n'), 'two places');
assert.deepEqual(toEdits('ui/x.tsx', file, file), [], 'no change, no edits');

const rep = ['a', 'b', 'a', 'b', 'a'].join('\n');
roundTrip(rep, ['a', 'X', 'a', 'Y', 'a'].join('\n'), 'repeated lines, two edits');
roundTrip(rep, ['a', 'b', 'a', 'b', 'a', 'b', 'a'].join('\n'), 'an insertion that copies its own context');

let seed = 7;
const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
for (let k = 0; k < 300; k++) {
  const lines = Array.from({ length: 3 + rand(12) }, () => ['x', 'y', '{', '}', 'foo()', ''][rand(6)]);
  const next = [...lines];
  for (let c = 0; c < 1 + rand(3); c++) {
    const at = rand(next.length + 1);
    [() => next.splice(at, 0, ['q', 'x', '}'][rand(3)]), () => next.splice(at, 1), () => { next[at] = 'w'; }][rand(3)]();
  }
  roundTrip(lines.join('\n'), next.join('\n'), `random case ${k}`);
}

const conflict = applyEdits('a b a', 'f', [{ file: 'f', old: 'a', new: 'c' }]);
assert.equal(conflict.conflicts.length, 1, 'an old text that appears twice is a conflict');

roundTrip('x\nx\nx', 'x\nx\nw', 'overlapping repeats');
assert.equal(applyEdits('x\nx\nx', 'f', [{ file: 'f', old: 'x\nx', new: 'y' }]).conflicts.length, 1, 'an old text that overlaps itself is a conflict');
