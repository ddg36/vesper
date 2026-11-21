import assert from 'node:assert/strict';
import { curtainPixel, screenCurtainPixel, splitPixel } from './compare.ts';

assert.equal(splitPixel(400, 0), 0);
assert.equal(splitPixel(400, 50), 200);
assert.equal(splitPixel(400, 100), 400);
assert.equal(splitPixel(401, 73), 293);
assert.equal(splitPixel(400, -5), 0);
assert.equal(splitPixel(400, 150), 400);

assert.equal(curtainPixel(50, 1000, { x: 200, z: 2 }, 10), 140,
  'editor export maps the screen-space curtain through zoom, pan, and crop');
assert.equal(screenCurtainPixel(50, { left: 50, width: 600 }, { left: 200, width: 400 }, 800), 300,
  'gallery export maps the curtain through an image offset and scale');
assert.equal(screenCurtainPixel(0, { left: 0, width: 400 }, { left: 50, width: 300 }, 600), -100,
  'out-of-image curtain points are clamped when composing the PNG');
assert.equal(screenCurtainPixel(50, { left: 0, width: 400 }, { left: 0, width: 0 }, 400), 200,
  'zero-width placeholder safely falls back to a percentage');

console.log('lightbox comparison geometry ok');
