// node --experimental-strip-types ui/src/modules/focus/scripts/focus.test.ts
import assert from 'node:assert/strict';
import { clock, current, doneToday, forEnergy, heat, left, nextRun, parked, streak, upcoming } from './focus.ts';

const task = (id: string, status: string, priority: string, updated_at: number) =>
  ({ id, capture_id: null, title: id, description: '', url: null, status, priority, updated_at }) as any;
const tasks = [task('a', 'open', 'low', 1), task('b', 'open', 'high', 5), task('c', 'doing', 'normal', 3), task('d', 'doing', 'low', 9), task('e', 'open', 'high', 2), task('f', 'done', 'normal', 7)];

assert.equal(current(tasks)?.id, 'd', 'the latest touched of the ones being done');
assert.equal(current([task('x', 'open', 'high', 1)]), null);
assert.deepEqual(upcoming(tasks).map(t => t.id), ['e', 'b', 'a'], 'high first, then the one waiting longest');
assert.deepEqual(parked([{ id: 'i1', content: 'x', tags: ['idea'], url: null, created_at: 1 }, { id: 'c', content: 'y', tags: [], url: null, created_at: 3 }, { id: 'i2', content: 'z', tags: ['idea'], url: null, created_at: 2 }]).map(c => c.id), ['i2', 'i1']);
const noon = new Date(2026, 8, 28, 12).getTime();
assert.deepEqual(doneToday([task('y', 'done', 'normal', noon - 60_000), task('old', 'done', 'normal', noon - 13 * 3600_000), task('o', 'open', 'normal', noon)], noon).map(t => t.id), ['y']);
assert.equal(left(null), null);
assert.equal(left(10_000, 4_000), 6_000);
assert.equal(left(10_000, 20_000), 0);
assert.deepEqual([clock(83_000), clock(25 * 60_000), clock(1)], ['1:23', '25:00', '0:01']);

// Heat map and streak: wins per day; a streak counts back from today (or yesterday, if today has none yet).
const day = 86_400_000;
const won = [task('w1', 'done', 'normal', noon), task('w2', 'done', 'normal', noon - 1000), task('w3', 'done', 'normal', noon - day), task('w4', 'done', 'normal', noon - 3 * day)];
const map = heat(won, 7, noon);
assert.deepEqual(map.map(d => d.count), [0, 0, 0, 1, 0, 1, 2]);
assert.equal(streak(won, noon), 2, 'today and yesterday; the day before that has none');
assert.equal(streak(won, noon + day), 2, 'a day not yet won keeps the streak');
assert.equal(streak(won, noon + 2 * day), 0);
// Low energy: small, low-stakes first.
assert.deepEqual(forEnergy([task('big', 'open', 'high', 1), task('tiny', 'open', 'low', 2), task('mid', 'open', 'normal', 3)], 'low').map(t => t.id), ['tiny', 'mid', 'big']);
// Sprints in a row: a start within 10 min of the last end continues it.
const r1 = nextRun(null, 0, 25 * 60_000);
const r2 = nextRun(r1, 30 * 60_000, 55 * 60_000);
const r3 = nextRun(r2, 90 * 60_000, 115 * 60_000);
assert.deepEqual([r1.count, r2.count, r3.count], [1, 2, 1]);
console.log('focus ok');

// Body doubling, tab hopping, time factor, welcome back.
import { checkInDue, CHECK_IN_MS, hops, HOP_WINDOW, AWAY_MS, timeFactor, welcomeBack } from './focus.ts';
assert.equal(checkInDue(0, CHECK_IN_MS - 1), false);
assert.equal(checkInDue(0, CHECK_IN_MS), true);
const T = 1_000_000;
assert.deepEqual(hops([T - HOP_WINDOW - 1, T - 1000, T - 900, T - 800, T - 700], T), { times: [T - 1000, T - 900, T - 800, T - 700], hopping: false }, 'old switches forgotten');
assert.equal(hops([T - 5, T - 4, T - 3, T - 2, T - 1], T).hopping, true);
assert.equal(timeFactor([{ estimate: 10, real: 20 }, { estimate: 10, real: 10 }]), null, 'too few to say');
assert.equal(timeFactor([{ estimate: 10, real: 20 }, { estimate: 10, real: 10 }, { estimate: 30, real: 45 }]), 1.5);
assert.equal(timeFactor([{ estimate: 10, real: 5 }, { estimate: 10, real: 10 }, { estimate: 10, real: 20 }, { estimate: 10, real: 40 }, { estimate: 0, real: 9 }]), 1.5, 'even count: the middle two; no estimate: left out');
assert.equal(welcomeBack({ at: T - AWAY_MS }, false, T), true);
assert.equal(welcomeBack({ at: T - AWAY_MS }, true, T), false, 'not during a sprint');
assert.equal(welcomeBack({ at: T - 1000 }, false, T), false);
assert.equal(welcomeBack(null, false, T), false);
console.log('focus extras ok');

import { fromCaptures } from './focus.ts';
const D = 24 * 60 * 60 * 1000;
const caps = [{ id: 'a', created_at: 10 * D - 1000 }, { id: 'b', created_at: 10 * D - 500 }, { id: 'c', created_at: 5 * D }, { id: 'd', created_at: 10 * D - 100 }];
assert.deepEqual(fromCaptures(caps, [{ capture_id: 'd' }, { capture_id: null }], 10 * D).map(c => c.id), ['b', 'a'], 'newest first, taken and old ones out');
console.log('captures ok');

import { nextUnlock, unlocked } from './focus.ts';
assert.deepEqual(unlocked(0), ['classic']);
assert.deepEqual(unlocked(15), ['classic', 'ring', 'comet']);
assert.equal(nextUnlock(4)?.look, 'ring');
assert.equal(nextUnlock(30), null, 'all open');
console.log('unlocks ok');

import { inLane } from './focus.ts';
const laneTasks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
assert.deepEqual(inLane(laneTasks, { b: 'home' }, 'main').map(x => x.id), ['a', 'c'], 'unplaced tasks are the main lane\'s');
assert.deepEqual(inLane(laneTasks, { b: 'home' }, 'home').map(x => x.id), ['b']);
console.log('lanes ok');
