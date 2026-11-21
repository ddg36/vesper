// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/canvas/instruct.test.ts
import assert from 'node:assert/strict';
import { formatInstruction, proposalOf } from './instruct.ts';

const css = 'a\nb\n.top {\n  padding: 0;\n}\nz';
const edit = formatInstruction({ path: '.vesper/canvas/moon/style.css', lines: { from: 3, to: 5 }, message: 'More room', mode: 'edit', locked: true }, css);
assert.equal(edit, [
  '[canvas] · .vesper/canvas/moon/style.css · lines 3–5 · edit · only these lines may change',
  'More room',
  '```\n3| .top {\n4|   padding: 0;\n5| }\n```',
].join('\n\n'));

const suggest = formatInstruction({ path: '.vesper/canvas/moon/style.css', lines: null, message: 'Cozier', mode: 'suggest', edited: ['.vesper/canvas/moon/index.html'] }, css, ' Calm, violet. ');
assert.ok(suggest.includes('write your proposed version as .vesper/canvas/moon/style.proposal.css'));
assert.ok(suggest.includes('I edited index.html by hand'));
assert.ok(suggest.endsWith('Brief for this canvas: Calm, violet.'));
assert.ok(!suggest.includes('```'), 'no lines, no excerpt');

const variants = formatInstruction({ path: '.vesper/canvas/moon/index.html', lines: null, message: 'Three moods', mode: 'variants', pick: { tag: 'button', text: 'Order' }, sketch: [[1, 2, 3, 4]] }, '<p>');
assert.ok(variants.includes('.vesper/canvas/moon.a/, .vesper/canvas/moon.b/ and .vesper/canvas/moon.c/'));
assert.ok(variants.includes('I pointed at <button> "Order" in the page.'));
assert.ok(variants.includes('the picture goes with this message'));

// Numbers keep their column when the lines cross a digit.
const long = Array.from({ length: 12 }, (_, i) => `l${i + 1}`).join('\n');
assert.ok(formatInstruction({ path: 'x.js', lines: { from: 9, to: 10 }, message: 'm', mode: 'edit' }, long).includes(' 9| l9\n10| l10'));
assert.equal(proposalOf('a/b/style.css'), 'a/b/style.proposal.css');
console.log('instruct ok');
