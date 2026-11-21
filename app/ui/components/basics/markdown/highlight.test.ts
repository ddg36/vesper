// node --experimental-strip-types ui/components/basics/markdown/highlight.test.ts
import assert from 'node:assert/strict';
import { highlight } from './highlight.ts';

const kinds = (text: string, lang: string) => highlight(text, lang).filter(p => p.kind).map(p => `${p.kind}:${p.text}`);

// Joined back, the pieces are always the text, untouched.
for (const [text, lang] of [['const a = "x"; // hi\nfn(1)', 'ts'], ['<div class="a">x</div>', 'html'], ['{"a": 1, "b": true}', 'json'], ['SELECT * FROM t -- c', 'sql'], ['key: 1 # c', 'yaml']]) {
  assert.equal(highlight(text, lang).map(p => p.text).join(''), text);
}
assert.deepEqual(kinds('const a = "x"; // hi', 'ts'), ['kw:const', 'str:"x"', 'cm:// hi']);
assert.deepEqual(kinds('def f(x):\n  return 1  # one', 'python'), ['kw:def', 'fn:f', 'kw:return', 'num:1', 'cm:# one']);
assert.deepEqual(kinds('{"a": 1, "b": true}', 'json'), ['key:"a"', 'num:1', 'key:"b"', 'kw:true']);
assert.deepEqual(kinds('<a href="x">', 'html'), ['tag:<a', 'attr:href', 'str:"x"', 'tag:>']);
assert.deepEqual(kinds('select id from t', 'SQL'), ['kw:select', 'kw:from']);
// A string hides what looks like a comment or a keyword inside it.
assert.deepEqual(kinds('"// not if"', 'js'), ['str:"// not if"']);
// Unknown languages stay plain.
assert.deepEqual(highlight('anything', 'brainfuck'), [{ kind: '', text: 'anything' }]);
console.log('highlight: ok');
