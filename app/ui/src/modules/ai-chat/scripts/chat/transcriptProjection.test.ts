// Run: node --experimental-strip-types app/ui/src/modules/ai-chat/scripts/chat/transcriptProjection.test.ts
import assert from 'node:assert/strict';
import { TranscriptProjection } from './transcriptProjection.ts';
import { groupShell, mergeTurns, type Message } from './transcript.ts';
import { greetingsFirst } from '../characters/group.ts';

const shown = new Set(['user', 'assistant', 'bashExecution', 'compactionSummary', 'branchSummary', 'notice', 'custom']);
const reference = (messages: Message[]) => groupShell(mergeTurns(greetingsFirst(messages.filter(m => shown.has(m.role)))));
const message = (role: string, text: string, entryId?: string): Message =>
  ({ role, entryId, content: [{ type: 'text', text }] });
const saved: Message[] = [
  message('user', 'What happened?', 'u1'),
  { role: 'custom', content: [], customType: 'vesper-greeting' } as unknown as Message,
  message('assistant', 'Working', 'a1'),
  message('assistant', ' on the bug', 'a2'),
  { role: 'toolResult', toolCallId: 'call1', content: [{ type: 'text', text: 'done' }] },
  message('bashExecution', 'hello', 'b1'),
  message('bashExecution', 'world', 'b2'),
  message('user', 'Next issue', 'u2'),
];
const projection = new TranscriptProjection();
let current = [...saved, message('assistant', '')];
let state = projection.project(current);
assert.deepEqual(state.grouped, reference(current));
const originalResults = state.results;
const firstGroup = state.grouped[0];
for (let i = 1; i <= 120; i++) {
  current = [...current.slice(0, -1), message('assistant', 'x'.repeat(i))];
  state = projection.project(current);
  assert.deepEqual(state.grouped, reference(current), 'streaming must preserve grouping at every update');
  assert.strictEqual(state.results, originalResults, 'unchanged tool results should retain their Map');
  assert.strictEqual(state.grouped[0], firstGroup, 'historical view should retain its identity');
}
// A new assistant that follows another assistant must merge as one turn.
const consecutive = [message('user', 'go', 'u1'), message('assistant', 'A', 'a1'), message('assistant', 'B')];
state = projection.project(consecutive);
for (const updated of ['BC', 'BCD']) {
  const next = [...consecutive.slice(0, -1), message('assistant', updated)];
  state = projection.project(next);
  assert.deepEqual(state.grouped, reference(next));
}
// Modifying the prefix invalidates the cache, even if the final entry is live.
const edited = [...current];
edited[0] = message('user', 'Changed history', 'u1');
state = projection.project(edited);
assert.deepEqual(state.grouped, reference(edited));
assert.notStrictEqual(state.results, originalResults);
// Model completion / tool results must also rebuild, not retain an old delta.
const finished = [...edited.slice(0, -1), message('assistant', 'finished', 'a3')];
assert.deepEqual(projection.project(finished).grouped, reference(finished));
console.log('incremental transcript projection parity and stable history ok');
