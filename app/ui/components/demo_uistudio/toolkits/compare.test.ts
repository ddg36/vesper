import assert from 'node:assert/strict';
import { splitPixel } from './compare.ts';

assert.equal(splitPixel(400, 0), 0, 'original half is empty at 0%');
assert.equal(splitPixel(400, 25), 100, 'curtain uses exact horizontal coordinates');
assert.equal(splitPixel(400, 50), 200, 'halves meet at the midpoint');
assert.equal(splitPixel(401, 73), 293, 'non-even widths round to the nearest pixel');
assert.equal(splitPixel(400, -20), 0, 'drag outside the left edge clamps');
assert.equal(splitPixel(400, 300), 400, 'drag outside the right edge clamps');
console.log('image comparison ok');
