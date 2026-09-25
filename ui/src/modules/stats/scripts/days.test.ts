// Run: node --experimental-strip-types ui/src/modules/stats/scripts/days.test.ts
import assert from 'node:assert/strict';
import { fillDays } from './days.ts';

const filled = fillDays([{ day: '2026-09-23', runs: 2, input: 10, output: 5, cost: 0 }], 3, new Date(2026, 8, 24));
assert.deepEqual(filled, [
  { day: '2026-09-22', tokens: 0, runs: 0 },
  { day: '2026-09-23', tokens: 15, runs: 2 },
  { day: '2026-09-24', tokens: 0, runs: 0 },
]);
assert.equal(fillDays([], 30, new Date(2026, 2, 1))[0].day, '2026-01-31', 'month edges');
console.log('stats: ok');
