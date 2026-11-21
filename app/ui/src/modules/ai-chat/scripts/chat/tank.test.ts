// node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/tank.test.ts
import assert from 'node:assert/strict';
import { tank, textTokens } from './tank.ts';

assert.equal(textTokens('abcdefgh'), 2);
// Plenty of room: nothing to say.
const easy = tank({ context: 10_000, window: 100_000, text: 'hello there', files: [], images: [] });
assert.deepEqual([easy.level, easy.tips, Math.round(easy.full! * 100)], ['ok', [], 10]);
// Nearly full with two big screenshots: combine them first, then compact.
const tight = tank({ context: 80_000, window: 100_000, text: 'look', files: [], images: [{ w: 1920, h: 1080 }, { w: 1920, h: 1080 }] });
assert.equal(tight.level, 'tight');
assert.deepEqual(tight.tips, ['combine', 'compact']);
// Over, mostly because of an attached file: drop it.
const over = tank({ context: 5_000, window: 20_000, text: 'fix', files: ['x'.repeat(80_000)], images: [] });
assert.deepEqual([over.level, over.tips], ['over', ['drop_files']]);
// No known window: never a warning.
assert.equal(tank({ context: 1e9, text: 'x', files: [], images: [] }).level, 'ok');
console.log('tank ok');
