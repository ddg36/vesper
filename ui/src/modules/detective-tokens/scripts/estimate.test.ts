// Run: node --experimental-strip-types ui/src/modules/detective-tokens/scripts/estimate.test.ts
import assert from 'node:assert/strict';
import { estimate } from './estimate.ts';

assert.deepEqual(estimate(''), { chars: 0, words: 0, tokens: 0, base: 0, cjk: 0, code: 0 });
const en = estimate('hello world, how are you');
assert.equal(en.words, 5);
assert.equal(en.tokens, Math.ceil(24 / 4));
assert.ok(estimate('漢字漢字').tokens > estimate('abcd').tokens, 'CJK weighs more');
assert.equal(estimate('f(x){}').code, 4);
assert.equal(estimate('😀😀').chars, 2, 'characters, not UTF-16 units');
console.log('estimate: ok');
