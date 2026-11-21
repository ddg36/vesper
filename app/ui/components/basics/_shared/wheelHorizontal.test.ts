import assert from 'node:assert/strict';
import { horizontalWheelDelta as wheel } from './wheelHorizontal.ts';

assert.equal(wheel(0, 120), 120, 'ordinary wheel moves horizontally');
assert.equal(wheel(0, -120), -120, 'both directions are supported');
assert.equal(wheel(40, 0), 40, 'trackpad horizontal gesture');
assert.equal(wheel(40, 10), 40, 'horizontal diagonal gesture stays horizontal');
assert.equal(wheel(5, 80), 80, 'vertical gesture drives the strip');
assert.equal(wheel(0, 3, 1), 48, 'line-based wheel events');
assert.equal(wheel(0, 1, 2, 220), 220, 'page-based wheel events');
assert.equal(wheel(0, 0), 0);
assert.equal(wheel(NaN, 20), 0);
console.log('horizontal wheel normalization ok');
