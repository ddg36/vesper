import assert from 'node:assert/strict';
import { clockOf, coldCost, leftLabel, slotWait, readEta, cachedPct, cacheTrail, cacheBreak, cacheCauses, causeKey, type Pulse } from './pulse.ts';

const pulse: Pulse = {
  alive: true, generation: 2, born_at: 1_000, loaded_at: 1_000, busy: false,
  sleep_at: 901_000, idle_ms: 900_000, extension_changed_at: 500, cache_retention: 'short',
};
const claude = { promptCache: { short: 300, long: 3600 }, cost: { input: 3, cacheWrite: 3.75, cacheRead: 0.3 } };

// A local model follows its Pi: awake until sleep_at, cold once stopped.
assert.deepEqual(clockOf(pulse, { id: 'gemma' }, 0, 1_000), { kind: 'pi', span: 900_000, stale: false, left: 900_000 });
assert.equal(clockOf({ ...pulse, alive: false }, {}, 0, 1_000).left, 0);
assert.equal(clockOf({ ...pulse, busy: true }, {}, 0, 950_000).left, 900_000, 'a working Pi never sleeps');

// A cloud model with a prompt cache follows the cache tier Pi uses.
assert.deepEqual(clockOf(pulse, claude, 10_000, 70_000), { kind: 'cache', span: 300_000, stale: false, left: 240_000 });
assert.equal(clockOf({ ...pulse, cache_retention: 'long' }, claude, 10_000, 70_000).left, 3_540_000);
assert.equal(clockOf(pulse, claude, 10_000, 400_000).left, 0, 'expired');

// Stale: the extension changed after this Pi loaded it; a reload makes it fresh.
assert.equal(clockOf({ ...pulse, extension_changed_at: 2_000 }, {}, 0, 3_000).stale, true);
assert.equal(clockOf({ ...pulse, extension_changed_at: 2_000, loaded_at: 2_500 }, {}, 0, 3_000).stale, false);
assert.equal(clockOf({ ...pulse, alive: false, extension_changed_at: 2_000 }, {}, 0, 3_000).stale, false, 'a sleeping Pi wakes fresh');

// A cold cache writes the context again: 100k tokens at (3.75 - 0.3) $/M.
assert.equal(coldCost(claude, 'short', 100_000)?.toFixed(3), '0.345');
assert.equal(coldCost(claude, 'long', 100_000)?.toFixed(3), '0.570');
assert.equal(coldCost({ id: 'gemma' }, 'short', 100_000), null);

assert.deepEqual([leftLabel(0), leftLabel(45_200), leftLabel(12 * 60_000 + 5)], [null, '46s', '12m']);
console.log('pulse ok');

assert.equal(slotWait(null), null);
assert.equal(slotWait({ busy: false, prompt: 9, read: 9, cache: 0, decoded: 3 }), null, 'idle: nothing to say');
assert.deepEqual(slotWait({ busy: true, prompt: 48_000, read: 20_640, cache: 0, decoded: 0 }), { kind: 'reading', pct: 43 });
assert.deepEqual(slotWait({ busy: true, prompt: 100, read: 100, cache: 0, decoded: 0 }), { kind: 'reading', pct: 99 }, 'never 100 before the first token');
assert.deepEqual(slotWait({ busy: true, prompt: 100, read: 100, cache: 0, decoded: 12 }), { kind: 'queued' }, 'writing while this chat waits: another chat first');

const at = (read: number) => ({ busy: true, prompt: 50_000, read, cache: 30_000, decoded: 0 });
assert.equal(readEta(at(30_000), at(36_000), 3_000), 7, '6000 tokens in 3 s: 14000 left take 7 s');
assert.equal(readEta(null, at(36_000), 3_000), null, 'one sample: no pace yet');
assert.equal(readEta({ ...at(30_000), prompt: 9 }, at(36_000), 3_000), null, 'another prompt');
assert.equal(readEta(at(36_000), at(36_000), 3_000), null, 'no progress: no guess');
assert.equal(cachedPct(at(0)), 60);

const turns = [
  { role: 'user' },
  { role: 'assistant', usage: { input: 15_000, cacheRead: 0 } },
  { role: 'assistant', usage: { input: 290, cacheRead: 14_577 } },
  { role: 'assistant', usage: { input: 0, output: 0 } },
  { role: 'assistant', usage: { input: 15_100, cacheRead: 200 } },
];
assert.deepEqual(cacheTrail(turns), [0, 98, 1], 'a failed request (no prompt) is left out');
assert.equal(cacheBreak([0, 98, 1]), 2, 'warm to cold');
assert.equal(cacheBreak([0, 97, 99]), -1, 'the first, cold request is no break');

const withMarks = [
  { role: 'assistant', usage: { input: 15_000, cacheRead: 0 } },
  { role: 'prefix', changed: ['tools'] },
  { role: 'assistant', usage: { input: 0, output: 0 } },
  { role: 'assistant', usage: { input: 15_100, cacheRead: 200 } },
  { role: 'assistant', usage: { input: 300, cacheRead: 15_000 } },
];
assert.deepEqual(cacheCauses(withMarks), [[], ['tools'], []], 'a mark goes to the next request with a prompt');
assert.equal(causeKey(['tools']), 'tools');
assert.equal(causeKey(['system', 'tools']), 'both');
assert.equal(causeKey([]), 'elsewhere');
