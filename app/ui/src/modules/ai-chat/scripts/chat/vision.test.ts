// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/vision.test.ts
import assert from 'node:assert/strict';
import { short, visionTokens } from './vision.ts';

assert.equal(visionTokens(280, 140), 10 * 5, 'a small image: its patches');
assert.ok(visionTokens(3840, 2160) <= 1300, 'a 4K screenshot is shrunk under the cap first');
assert.ok(visionTokens(3840, 2160) > visionTokens(1280, 720), 'still the bigger one costs more');
assert.equal(visionTokens(0, 100), 0);
assert.deepEqual([short(950), short(1234)], ['950', '1.2k']);
console.log('vision ok');
