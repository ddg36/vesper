// Run: node --experimental-strip-types app/ui/src/modules/ai-chat/scripts/chat/streamBatch.test.ts
import assert from 'node:assert/strict';
import { compactStreamEvents } from './streamBatch.ts';
import { applyEvent, emptyTranscript } from './transcript.ts';

const delta = (type: string, index: number, value: string) =>
  ({ type: 'message_update', assistantMessageEvent: { type, contentIndex: index, delta: value } });
const stream = [
  { type: 'agent_start' },
  { type: 'message_start', message: { role: 'assistant', content: [] } },
  delta('text_start', 0, ''),
  ...Array.from({ length: 300 }, (_, i) => delta('text_delta', 0, String(i % 10))),
  delta('text_end', 0, 'final'),
  delta('thinking_start', 1, ''),
  ...Array.from({ length: 100 }, (_, i) => delta('thinking_delta', 1, String(i % 10))),
  { type: 'tool_execution_start', toolCallId: 't', toolName: 'bash', args: {} },
  ...Array.from({ length: 100 }, (_, i) => ({ type: 'tool_execution_update', toolCallId: 't',
    partialResult: { content: [{ type: 'text', text: String(i) }] } })),
  { type: 'tool_execution_end', toolCallId: 't', result: { content: [{ type: 'text', text: 'done' }] }, isError: false },
];
const baseline = stream.reduce((state, event) => applyEvent(state, event, 100), emptyTranscript);
const compacted = compactStreamEvents(stream);
const actual = compacted.reduce((state, event) => applyEvent(state, event, 100), emptyTranscript);
assert.deepEqual(actual, baseline);
assert.ok(compacted.length < stream.length / 20, 'consecutive deltas should collapse');
const boundaries = compactStreamEvents([
  delta('text_delta', 0, 'A'),
  delta('text_delta', 1, 'B'),
  delta('thinking_delta', 1, 'C'),
  delta('text_delta', 0, 'D'),
]);
assert.equal(boundaries.length, 4, 'different blocks and event types must preserve order');
const raw = delta('text_delta', 0, 'x');
const joined = compactStreamEvents([raw, delta('text_delta', 0, 'y')]);
assert.equal(raw.assistantMessageEvent.delta, 'x', 'do not mutate original WebSocket events');
assert.equal(joined[0].assistantMessageEvent.delta, 'xy');
const timed = compactStreamEvents([
  { ...delta('text_delta', 0, ''), receivedAt: 10 },
  { ...raw, receivedAt: 20 },
  { ...delta('text_delta', 0, 'y'), receivedAt: 30 },
]);
assert.equal(timed[1].receivedAt, 20, 'measure the first delta containing output');
assert.equal(timed[1].assistantMessageEvent.delta, 'xy');
console.log('stream coalescing and replay parity ok');
