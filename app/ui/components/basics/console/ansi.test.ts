// node --experimental-strip-types ui/components/basics/console/ansi.test.ts
import assert from 'node:assert/strict';
import { ansi, carriage, plain } from './ansi.ts';

assert.deepEqual(ansi('no escapes'), [{ text: 'no escapes' }]);
assert.deepEqual(ansi('\x1b[1mbold\x1b[0m rest'), [{ text: 'bold', bold: true }, { text: ' rest' }]);
assert.deepEqual(ansi('\x1b[1;31mE\x1b[22m!\x1b[39m.'), [{ text: 'E', bold: true, color: 1 }, { text: '!', bold: false, dim: false, color: 1 }, { text: '.', bold: false, dim: false, color: undefined }]);
assert.deepEqual(ansi('\x1b[92mok'), [{ text: 'ok', color: 10 }]);
// 256 colors: the first 16 kept, the rest ignored; truecolor's r;g;b is never read as codes (2 = dim).
assert.deepEqual(ansi('\x1b[38;5;4ma\x1b[38;5;200mb\x1b[38;2;2;2;2mc'), [{ text: 'a', color: 4 }, { text: 'b', color: 4 }, { text: 'c', color: 4 }]);
// Cursor moves, clears and links are dropped.
assert.equal(plain('\x1b[2K\x1b[1Gdone \x1b]8;;https://x.y\x07link\x1b]8;;\x07 \x1b[32m✓\x1b[0m'), 'done link ✓');
// Progress bars: each line keeps its last rewrite; \r\n is a plain newline.
assert.equal(carriage('get 10%\rget 55%\rget 100%\ndone\r\n'), 'get 100%\ndone\n');
assert.equal(plain('\x1b[32m 5%\r\x1b[32m99%\x1b[0m\r'), '99%');
console.log('ansi ok');
