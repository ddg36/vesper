// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/chat/transcript.test.ts
import assert from 'node:assert/strict';
import { applyEvent, blocks, emptyTranscript, fromEntries, isLocalUrl, keepLive, tokenUse, withLive, type Transcript } from './transcript.ts';

// The record sequence from Pi docs json.md, plus thinking and a tool call.
const events = [
  { type: 'agent_start' },
  { type: 'message_start', message: { role: 'user', content: 'hi' } },
  { type: 'message_end', message: { role: 'user', content: 'hi' } },
  { type: 'message_start', message: { role: 'assistant', content: [] } },
  { type: 'message_update', assistantMessageEvent: { type: 'thinking_start', contentIndex: 0 } },
  { type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', contentIndex: 0, delta: 'hm' } },
  { type: 'message_update', assistantMessageEvent: { type: 'text_start', contentIndex: 1 } },
  { type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 1, delta: 'Hel' } },
  { type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 1, delta: 'lo' } },
  { type: 'message_update', assistantMessageEvent: { type: 'toolcall_start', contentIndex: 2, id: 'c1', toolName: 'bash' } },
  { type: 'message_update', assistantMessageEvent: { type: 'toolcall_end', contentIndex: 2, toolCall: { id: 'c1', name: 'bash', arguments: { command: 'ls' } } } },
  { type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'ls' } },
  { type: 'tool_execution_update', toolCallId: 'c1', toolName: 'bash', partialResult: { content: [{ type: 'text', text: 'a' }] } },
];

let state: Transcript = emptyTranscript;
for (const event of events) state = applyEvent(state, event, 100);
assert.equal(state.busy, true);
assert.equal(state.messages.length, 2);
const live = blocks(state.messages[1]);
assert.deepEqual(live[0], { type: 'thinking', thinking: 'hm' });
assert.deepEqual(live[1], { type: 'text', text: 'Hello' });
assert.equal((live[2] as any).name, 'bash');
assert.deepEqual(state.tools.c1, { name: 'bash', args: { command: 'ls' }, status: 'running', output: 'a', startedAt: 100 });

const final = { role: 'assistant', content: [{ type: 'text', text: 'Hello!' }], stopReason: 'stop' };
state = applyEvent(state, { type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash', result: { content: [{ type: 'text', text: 'a\nb' }], details: { exit: 0 } }, isError: false }, 350);
assert.equal(state.tools.c1.endedAt, 350);
assert.deepEqual(state.tools.c1.details, { exit: 0 }, 'details kept for the tool view');
state = applyEvent(state, { type: 'message_end', message: final });
state = applyEvent(state, { type: 'agent_settled' });
assert.equal(state.tools.c1.status, 'done');
assert.equal(state.tools.c1.output, 'a\nb');
assert.deepEqual(state.messages[1], final, 'message_end is authoritative');
assert.equal(state.busy, false);
assert.equal(applyEvent(state, { type: 'unknown_future_event' }), state);

// History from get_entries: only the active branch, with entry ids.
const u1 = { role: 'user', content: 'hi', timestamp: 1 };
const a1 = { role: 'assistant', content: [{ type: 'text', text: 'hey' }], timestamp: 2 };
const u2 = { role: 'user', content: 'again', timestamp: 3 };
const entries = [
  { type: 'model_change', id: 'm', parentId: null },
  { type: 'message', id: 'e1', parentId: 'm', message: u1 },
  { type: 'message', id: 'e2', parentId: 'e1', message: a1 },
  { type: 'message', id: 'old', parentId: 'e1', message: { role: 'assistant', content: 'abandoned', timestamp: 9 } },
  { type: 'message', id: 'e3', parentId: 'e2', message: u2 },
];
const history = fromEntries(entries, 'e3', true);
assert.deepEqual(history.messages.map(m => m.entryId), ['e1', 'e2', 'e3']);
assert.deepEqual(fromEntries([], null).messages, []);

// Events that arrived while it loaded: u2 is already there, the answer is new.
const a2 = { role: 'assistant', content: [{ type: 'text', text: 'yes' }], timestamp: 4 };
let merged = withLive(history, [
  { type: 'message_end', message: u2 },
  { type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'lost' } },
  { type: 'message_start', message: { ...a2, content: [] } },
  { type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'ye' } },
]);
assert.equal(merged.messages.length, 4, 'u2 not added twice');
assert.deepEqual(blocks(merged.messages[1]), [{ type: 'text', text: 'hey' }], 'a delta never edits a saved message');
assert.deepEqual(blocks(merged.messages[3]), [{ type: 'text', text: 'ye' }]);
merged = applyEvent(merged, { type: 'message_end', message: a2 });
assert.deepEqual(merged.messages[3], a2);
// Attached mid-answer (its start came before): message_end adds it, keeps u2.
assert.deepEqual(applyEvent(history, { type: 'message_end', message: a2 }).messages.map(m => m.timestamp), [1, 2, 3, 4]);
// Local vs cloud models, by where their server is.
for (const url of ['http://localhost:8080/v1', 'http://127.0.0.1:8888/v1', 'http://[::1]:1/', 'http://192.168.1.5/v1', 'http://172.20.0.2/', 'http://box.local/']) assert.ok(isLocalUrl(url), url);
for (const url of ['https://api.anthropic.com', 'https://172.32.0.1/', 'not a url', undefined]) assert.ok(!isLocalUrl(url), String(url));
// Queues and the turn's pace.
let turn = applyEvent(emptyTranscript, { type: 'agent_start' }, 1000);
turn = applyEvent(turn, { type: 'queue_update', steering: ['now'], followUp: ['later'] });
assert.deepEqual(turn.queue, { steering: ['now'], followUp: ['later'] });
turn = applyEvent(turn, { type: 'message_end', message: { role: 'assistant', content: [], timestamp: 1500, usage: { input: 10, output: 40, totalTokens: 50 } } });
turn = applyEvent(turn, { type: 'agent_settled' }, 3000);
assert.deepEqual(turn.lastTurn, { ms: 2000, output: 40 });
assert.equal(turn.busy, false);
assert.deepEqual(keepLive(emptyTranscript, turn).lastTurn, turn.lastTurn, 'a history reload keeps the pace and the queue');
assert.deepEqual(tokenUse(turn.messages), { total: 50, context: 50 });
assert.equal(applyEvent(turn, { type: 'vesper_process_exit' }).queue, undefined);
// Compaction and branch summaries are marks on the branch; a `!command` streams.
const marked = fromEntries([
  { type: 'message', id: 'a', parentId: null, message: u1 },
  { type: 'compaction', id: 'c', parentId: 'a', summary: 'we talked', tokensBefore: 900, timestamp: '2024-12-03T14:10:00.000Z' },
  { type: 'message', id: 'b', parentId: 'c', message: { role: 'bashExecution', command: 'ls', output: 'x', exitCode: 0, timestamp: 5 } },
], 'b');
assert.deepEqual(marked.messages.map(m => m.role), ['user', 'compactionSummary', 'bashExecution']);
assert.equal(marked.messages[1].tokensBefore, 900);
let shell = { ...emptyTranscript, messages: [{ role: 'bashExecution', command: 'ls', content: [], output: '' }] } as Transcript;
shell = applyEvent(shell, { type: 'bash_execution_update', delta: 'a\n' });
shell = applyEvent(shell, { type: 'bash_execution_update', delta: 'b' });
assert.equal(shell.messages[0].output, 'a\nb');
console.log('transcript: ok');
