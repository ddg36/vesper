import assert from 'node:assert/strict';
import { historyConfirmed, historyWithFallback, retryableAttachFailure } from './historyRecovery.ts';
import { applyEvent, emptyTranscript, fromEntries, keepLive, withLive } from './transcript.ts';

const existing = {
  entries: [
    { id: 'root', parentId: null, type: 'message', message: { role: 'user', content: 'saved', timestamp: 1 } },
    { id: 'reply', parentId: 'root', type: 'message', message: { role: 'assistant', content: 'restored', timestamp: 2 } },
  ],
  leafId: 'reply',
};
assert.equal(historyConfirmed({ entries: [], leafId: null }, false), false,
  'an empty REST response before Pi attach must not erase an old conversation');
assert.equal(historyConfirmed({ entries: [], leafId: null }, true), true,
  'a confirmed new empty chat must not load indefinitely');
assert.equal(historyConfirmed(existing, false), true,
  'saved messages are valid before the Pi process is started');
assert.equal(retryableAttachFailure('internal'), true, 'a transient attach DB lock can be retried');
assert.equal(retryableAttachFailure('internal', 17), false, 'a failed command must never cause an attach retry');
assert.equal(retryableAttachFailure('chat.not_found'), false, 'permanent failures must not retry');
assert.equal(retryableAttachFailure('permission.denied'), false);
let restCalls = 0;
let { snapshot, source } = await historyWithFallback(
  async () => existing,
  async () => { restCalls++; return existing; },
);
assert.equal(source, 'pi');
assert.equal(restCalls, 0, 'do not read a second copy when Pi responds');
assert.equal(fromEntries(snapshot.entries, snapshot.leafId).messages.length, 2);

const timeout = Object.assign(new Error('ws.timeout'), { code: 'ws.timeout' });
({ snapshot, source } = await historyWithFallback(
  async () => { throw timeout; },
  async () => existing,
));
assert.equal(source, 'file', 'Pi timeouts must recover from the session file');
assert.deepEqual(fromEntries(snapshot.entries, snapshot.leafId).messages.map(m => m.content), ['saved', 'restored']);

const live = [
  { type: 'agent_start' },
  { type: 'message_end', message: { role: 'user', content: 'live', timestamp: 3 } },
];
const shown = live.reduce((t, ev) => applyEvent(t, ev), emptyTranscript);
assert.equal(shown.messages.length, 1, 'streaming remains visible before slow history completes');
const reconciled = withLive(
  keepLive(fromEntries(existing.entries, existing.leafId, shown.busy), shown),
  live,
);
assert.deepEqual(reconciled.messages.map(m => m.content), ['saved', 'restored', 'live']);
assert.equal(reconciled.busy, true);

await assert.rejects(
  historyWithFallback(
    async () => { throw timeout; },
    async () => { throw new Error('disk unavailable'); },
  ),
  e => e === timeout,
  'only a dual-source failure should surface the Pi timeout',
);
console.log('chat history fallback and live reconciliation ok');
