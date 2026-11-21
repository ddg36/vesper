import assert from 'node:assert/strict';
import { fitView, gridStep, HOME, middlePanVelocity, visibleArea, zoomAround } from './board.ts';

assert.deepEqual(zoomAround(HOME, 100, 100, 2), { z: 2, x: -100, y: -100 }, 'the point under the pointer stays put');
assert.equal(zoomAround(HOME, 0, 0, 1000).z, 10, 'never past the limit');
assert.equal(zoomAround(HOME, 0, 0, 0.0001).z, 0.1);

assert.deepEqual(fitView(null, 500, 300), HOME, 'nothing to fit: back to the origin');
const v = fitView({ x: 0, y: 0, w: 420, h: 220 }, 500, 300);
assert.equal(v.z, 1, 'room for the box plus padding');
assert.deepEqual({ x: v.x, y: v.y }, { x: 40, y: 40 }, 'centred');

assert.deepEqual(visibleArea({ x: -100, y: -50, z: 0.5 }, 500, 300), { x: 200, y: 100, w: 1000, h: 600 }, 'zoomed out shows more of the drawing');

assert.equal(gridStep(1), 40);
assert.equal(gridStep(0.25), 160, 'doubled until a cell is at least 26px');
assert.equal(gridStep(4), 20, 'halved until a cell is at most 110px');
assert.equal(middlePanVelocity(10), 0, 'middle click does not drift near its anchor');
assert.equal(middlePanVelocity(-20), -0.8400000000000001, 'moving down pans the page content up');
assert.equal(middlePanVelocity(1000), 24, 'auto-pan is speed-limited');
console.log('board ok');
