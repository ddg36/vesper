// node --experimental-strip-types ui/components/basics/markdown/parse.test.ts
import assert from 'node:assert/strict';
import { inline, parse, StreamingMarkdownParser } from './parse.ts';

const kinds = (md: string) => parse(md).map(b => b.t);

assert.deepEqual(kinds('# Title\n\nsome *text*\nnext line\n\n---\n> quote\n\n```rust\nfn main() {}\n```'), ['heading', 'paragraph', 'rule', 'quote', 'code']);
assert.deepEqual(parse('```rust\nfn main() {}\n```')[0], { t: 'code', lang: 'rust', text: 'fn main() {}' });
assert.deepEqual(parse('```\nunclosed')[0], { t: 'code', lang: '', text: 'unclosed' }, 'an unclosed fence runs to the end');

const list = parse('- a\n  - nested\n- [x] done\n- [ ] todo\n\n1. one\n2. two')!;
assert.equal(list.length, 2);
assert.ok(list[0].t === 'list' && !list[0].ordered);
if (list[0].t === 'list') {
  assert.deepEqual(list[0].items.map(i => i.task), [null, true, false]);
  assert.deepEqual(list[0].items[0].children.map(b => b.t), ['paragraph', 'list'], 'nested list lives in its item');
}
assert.ok(list[1].t === 'list' && list[1].ordered && list[1].items.length === 2);
assert.equal((parse('3. three\n4. four')[0] as any).start, 3);

const table = parse('| a | b |\n|---|:-:|\n| 1 | **2** |\nafter')!;
assert.equal(table[0].t, 'table');
assert.equal((table[0] as any).rows.length, 1);
assert.equal(table[1].t, 'paragraph');

assert.deepEqual(inline('a `x*y*` **b _c_** ~~d~~'), [
  { t: 'text', text: 'a ' }, { t: 'code', text: 'x*y*' }, { t: 'text', text: ' ' },
  { t: 'strong', children: [{ t: 'text', text: 'b ' }, { t: 'em', children: [{ t: 'text', text: 'c' }] }] },
  { t: 'text', text: ' ' }, { t: 'del', children: [{ t: 'text', text: 'd' }] },
]);
assert.deepEqual(inline('[docs](https://x.dev/a) and https://y.dev/b.'), [
  { t: 'link', href: 'https://x.dev/a', children: [{ t: 'text', text: 'docs' }] }, { t: 'text', text: ' and ' },
  { t: 'link', href: 'https://y.dev/b', children: [{ t: 'text', text: 'https://y.dev/b' }] }, { t: 'text', text: '.' },
]);
assert.deepEqual(inline('snake_case_name stays'), [{ t: 'text', text: 'snake_case_name stays' }], 'underscores inside words are text');
assert.deepEqual(inline('<script>alert(1)</script>'), [{ t: 'text', text: '<script>alert(1)</script>' }], 'html is text');
assert.equal((inline('[x](javascript:alert(1))')[0] as any).href, 'javascript:alert(1', 'the renderer, not the parser, refuses non-http links');

const streamingCases = [
  '# Title\n\nA paragraph with **bold**.\n\nAnother one with [a link](https://example.com).',
  'First\n\n```ts\nconst answer = 42;\n\nconsole.log(answer);\n```\n\nFinal',
  'Before\n\n- one\n  - nested\n\n- two\n\nAfter',
  'Before\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nAfter',
  'Before\n\n> a quotation\n> with two lines\n\nAfter',
  'First\n\n1. first\n2. second\n\n## Heading\n\nLast',
  'A paragraph\n\n~~~js\n// comment\n~~~\n\nNext',
  'A paragraph\n\n**unfinished then closed**\n\nFinal',
];
let streamingSnapshots = 0;
for (const source of streamingCases) {
  for (const width of [1, 3, 13, 64]) {
    const parser = new StreamingMarkdownParser();
    let input = '';
    for (let i = 0; i < source.length; i += width) {
      input += source.slice(i, i + width);
      const state = parser.update(input);
      assert.deepEqual([...state.complete.flat(), ...state.tail], parse(input),
        `partial Markdown must match full parse at offset ${i}`);
      streamingSnapshots++;
    }
    const reset = parser.update('Replaced\n\nnew content');
    assert.deepEqual([...reset.complete.flat(), ...reset.tail], parse('Replaced\n\nnew content'));
  }
}
const longReply = Array.from({ length: 120 }, (_, i) =>
  `## Section ${i}\n\n${'Lorem ipsum dolor sit amet. '.repeat(12)}\n\n`).join('');
const chunks = [];
for (let at = 128; at <= longReply.length + 128; at += 128) {
  chunks.push(longReply.slice(0, at));
}
const before = performance.now();
for (const content of chunks) parse(content);
const fullMs = performance.now() - before;
const stream = new StreamingMarkdownParser();
const after = performance.now();
for (const content of chunks) stream.update(content);
const streamingMs = performance.now() - after;
assert.deepEqual([...stream.update(longReply).complete.flat(), ...stream.update(longReply).tail], parse(longReply));
console.log('markdown streaming:', streamingSnapshots, 'snapshots; parse ms', fullMs.toFixed(1),
  'incremental ms', streamingMs.toFixed(1));
console.log('markdown: ok');
