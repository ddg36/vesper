// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/groups.test.ts
import assert from 'node:assert/strict';
import { ageOf, groupByAge } from './groups.ts';

const now = new Date(2026, 9, 2, 15, 30).getTime();
const at = (days: number, hour = 12) => new Date(2026, 9, 2 - days, hour).getTime();

assert.equal(ageOf(at(0, 0), now), 'today', 'since midnight is today');
assert.equal(ageOf(at(0, 0) - 1, now), 'yesterday', 'a second before midnight is yesterday');
assert.equal(ageOf(at(1, 0) - 1, now), 'week');
assert.equal(ageOf(at(6), now), 'week', 'six days back is still the week');
assert.equal(ageOf(at(7), now), 'older');

const chats = [{ id: 'a', updated_at: at(0) }, { id: 'b', updated_at: at(2) }, { id: 'c', updated_at: at(1) }, { id: 'd', updated_at: at(30) }];
assert.deepEqual(groupByAge(chats, now).map(g => [g.age, g.chats.map(c => c.id)]), [['today', ['a']], ['yesterday', ['c']], ['week', ['b']], ['older', ['d']]], 'given order kept inside a group');
assert.deepEqual(groupByAge([{ updated_at: at(40) }], now).map(g => g.age), ['older'], 'empty groups are left out');
console.log('groups ok');
