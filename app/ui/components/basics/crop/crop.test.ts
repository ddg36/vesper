import assert from 'node:assert/strict';
import { clampOffset, coverScale, sourceRect, zoomAt } from './crop.ts';

assert.equal(coverScale(1000, 500, 200, 300), 0.6, 'a wide picture in a tall frame: its height decides');
assert.equal(coverScale(400, 400, 200, 100), 0.5);
assert.deepEqual(clampOffset(50, -999, 1000, 500, 0.6, 200, 300), { x: 0, y: 0 }, 'never past an edge');
assert.deepEqual(clampOffset(-999, 0, 1000, 500, 0.6, 200, 300), { x: -400, y: 0 });
assert.deepEqual(zoomAt(0, 0, 1, 2, 100, 50), { x: -100, y: -50 }, 'the point under the pointer stays');
assert.deepEqual(sourceRect(-400, 0, 0.6, 200, 300), { sx: 400 / 0.6, sy: 0, sw: 200 / 0.6, sh: 500 });
