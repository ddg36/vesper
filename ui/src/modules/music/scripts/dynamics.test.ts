// Run: node --experimental-strip-types ui/src/modules/music/scripts/dynamics.test.ts
import assert from 'node:assert/strict';
import { compressDb, peaksOf, preview, transferDb } from './dynamics.ts';
import { PRESETS, ceilingCurve } from './engine.ts';

const c = { enabled: true, threshold: -20, ratio: 4, knee: 0 };
assert.equal(compressDb(-30, c), -30, 'below the threshold nothing changes');
assert.equal(compressDb(-4, c), -16, '16 dB over at 4:1 → 4 dB over');
assert.equal(compressDb(-4, { ...c, enabled: false }), -4);
assert.ok(transferDb(0, PRESETS.loud) <= PRESETS.loud.limiter.threshold + 1e-9, 'the limiter is a ceiling');
assert.equal(transferDb(-10, PRESETS.clean), -10, 'clean is transparent');
const sine = new Float32Array(48000).map((_, i) => Math.sin(i / 10));
const peaks = peaksOf([sine]);
assert.equal(peaks.channels.length, 1);
assert.ok(peaks.channels[0].maxs[10] > 0.9 && peaks.channels[0].mins[10] < -0.9);
const shaped = preview(peaks, 1, PRESETS.loud);
assert.ok(Math.max(...shaped.channels[0].maxs) <= Math.pow(10, -1 / 20) + 1e-6, 'preview respects the ceiling');
const curve = ceilingCurve(-6, 5);
assert.ok(Math.abs(curve[4] - Math.pow(10, -6 / 20)) < 1e-6 && curve[2] === 0);
console.log('dynamics: ok');
