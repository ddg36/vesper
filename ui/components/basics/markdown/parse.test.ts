// node --experimental-strip-types ui/components/basics/markdown/parse.test.ts
import assert from 'node:assert/strict';
import { inline, parse } from './parse.ts';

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

console.log('markdown: ok');
