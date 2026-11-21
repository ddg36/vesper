import assert from 'node:assert/strict';
import { toolTimeline, toolDuration } from './toolTimeline.ts';
import { emptyTranscript, type Transcript } from './transcript.ts';

const now = 70_000;
const input: Transcript = { ...emptyTranscript, busy: true, startedAt: 50_000,
  tools: {
    first: { name: 'bash', args: { command: 'echo hi' }, status: 'done', startedAt: 52_000, endedAt: 53_500, output: 'hi' },
    second: { name: 'read', args: { path: 'a.txt' }, status: 'running', startedAt: 68_000, output: '' },
    third: { name: 'grep', args: { pattern: 'a' }, status: 'running', startedAt: 69_000, output: '' },
  },
};
let timeline = toolTimeline(input, now);
assert.equal(timeline.turnElapsedMs, 20_000);
assert.equal(timeline.active.length, 2);
assert.equal(timeline.primary?.run.name, 'grep');
assert.equal(timeline.primary?.durationMs, 1_000);
assert.equal(timeline.recent[0].durationMs, 1_500);
assert.equal(toolDuration({ name: 'read', args: {}, status: 'done', output: '' }, now), null);
assert.equal(toolDuration({ name: 'read', args: {}, status: 'running', output: '', startedAt: now + 100 }, now), 0);

timeline = toolTimeline({ ...input, busy: false, startedAt: undefined, lastTurn: { ms: 23_000, output: 8 }, tools: {
  first: input.tools.first,
} }, now);
assert.equal(timeline.turnElapsedMs, 23_000);
assert.equal(timeline.active.length, 0);
assert.equal(timeline.lastCompleted?.run.name, 'bash');

const persistent: Transcript = { ...emptyTranscript, messages: [
  { role: 'assistant', content: [{ type: 'toolCall', id: 'past', name: 'bash', arguments: { command: 'ls' } }] },
  { role: 'toolResult', toolCallId: 'past', content: [{ type: 'text', text: 'files' }] },
] };
timeline = toolTimeline(persistent, now);
assert.equal(timeline.recent.length, 1);
assert.equal(timeline.recent[0].run.output, 'files');
assert.equal(timeline.recent[0].durationMs, null, 'past results do not invent elapsed times');
assert.equal(timeline.recent[0].status, 'done');
assert.equal(toolTimeline({ ...persistent, messages: persistent.messages.slice(0, 1) }, now).recent[0].status, 'unknown');
assert.equal(toolTimeline({ ...persistent, tools: { past: input.tools.first } }, now).recent.length, 1);
assert.equal(toolTimeline({ ...persistent, tools: { past: input.tools.first } }, now).recent[0].durationMs, 1_500);
assert.equal(toolTimeline({ ...emptyTranscript, tools: input.tools }, now, 2).recent.length, 2);
assert.equal(toolTimeline(emptyTranscript, now).turnElapsedMs, null);
console.log('tool timeline: ok');
