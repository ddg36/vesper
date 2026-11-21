import assert from 'node:assert/strict';
import { activeDeck } from './activeDeck.ts';

const old = ['chat-A', 'chat-B'];
assert.deepEqual(activeDeck(old, 'chat-C'), ['chat-A', 'chat-B', 'chat-C'],
  'a newly selected conversation is visible in the same render');
assert.equal(activeDeck(old, 'chat-A'), old,
  'an existing chat does not change tab order or trigger re-render');
assert.equal(activeDeck(old, null), old);
assert.deepEqual(activeDeck(['a', 'b', 'c', 'd'], 'e', 4), ['b', 'c', 'd', 'e'],
  'new chats respect the configured deck cap');
assert.deepEqual(activeDeck([], 'new'), ['new'],
  'creating a chat from an empty deck never renders a blank slot');
console.log('active chat deck ok');
