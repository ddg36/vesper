import assert from 'node:assert/strict';
import { frameAt, SECONDS } from './film.ts';

assert.deepEqual(frameAt(0, 3), { i: 0, local: 0, mix: 0 });
assert.equal(frameAt(SECONDS - 0.45, 3).mix > 0.4, true, 'the next fades in at the end of each');
assert.equal(frameAt(SECONDS + 1, 3).i, 1);
assert.equal(frameAt(99, 3).i, 2, 'the last stays');
assert.equal(frameAt(3 * SECONDS - 0.1, 3).mix, 0, 'nothing after the last');
console.log('film ok');
