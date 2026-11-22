import assert from 'node:assert/strict';
import { applyEvent, emptyTranscript, keepLive, measuredCompactionAfter, withLive } from './transcript.ts';
import { chatActivity, contextOccupancy } from './activity.ts';

const start = applyEvent(emptyTranscript, { type: 'agent_start' }, 1000);
assert.equal(chatActivity(start)?.phase, 'waiting');
assert.equal(chatActivity(start, { busy: true, prompt: 114000, read: 38000, cache: 0, decoded: 0 })?.phase, 'prefill');
assert.equal(chatActivity(start, { busy: true, prompt: 114000, read: 38000, cache: 0, decoded: 0 })?.promptRead?.pct, 33);
assert.equal(chatActivity(start, { busy: true, prompt: 114000, read: 500, cache: 0, decoded: 1 })?.phase, 'queued');
assert.equal(chatActivity(start)?.promptRead, undefined, 'no fabricated prefill pct without provider data');
const assistant = applyEvent(start, { type: 'message_start', message: { role: 'assistant', content: [] } }, 1800);
assert.equal(chatActivity(assistant)?.phase, 'waiting', 'an empty assistant start is not a token');
const talking = applyEvent(assistant, { type: 'message_update', assistantMessageEvent: { type: 'text_delta', contentIndex: 0, delta: 'Hello' } }, 2000);
assert.equal(talking.firstTokenAt, 2000);
assert.equal(chatActivity(talking)?.phase, 'generating');
const tool = applyEvent(talking, { type: 'tool_execution_start', toolCallId: 'one', toolName: 'bash', args: {} }, 2200);
assert.equal(chatActivity(tool)?.phase, 'tool');
const finished = applyEvent(talking, { type: 'message_end', message: {
  role: 'assistant', content: [{ type: 'text', text: 'Hello' }],
  timestamp: 2500, usage: { output: 190, totalTokens: 200 },
} }, 2500);
const end = applyEvent(finished, { type: 'agent_settled' }, 3900);
assert.equal(end.lastTurn?.firstTokenMs, 1000);
assert.equal(end.lastTurn?.tpsApprox, 100, 'verified output tokens / elapsed generation time');
assert.equal(end.activityHistory?.[0].kind, 'response');
assert.equal(keepLive(emptyTranscript, end).activityHistory?.length, 1);
assert.equal(chatActivity(end), null);
assert.deepEqual(contextOccupancy(114000, 130000), { context: 114000, window: 130000, pct: 87.6923076923077 });
assert.equal(contextOccupancy(0, 130000), null);

let compact = applyEvent(emptyTranscript, { type: 'compaction_start', reason: 'threshold' }, 5000);
assert.equal(compact.compactionStartedAt, 5000);
assert.equal(chatActivity(compact)?.phase, 'compacting');
compact = keepLive({ ...emptyTranscript }, compact);
assert.equal(chatActivity(compact)?.phase, 'compacting', 'history reload retains the active compaction');
compact = applyEvent(compact, { type: 'compaction_end', result: { tokensAfter: 20000 } }, 8100);
assert.equal(compact.lastCompaction?.ms, 3100);
assert.equal(compact.lastCompaction?.after, 20000);
assert.equal(compact.activityHistory?.at(-1)?.kind, 'compaction');
assert.equal(chatActivity(compact), null);
assert.equal(measuredCompactionAfter(compact, 15000), compact, 'a confirmed count must not be replaced');
const unmeasured = applyEvent(applyEvent(emptyTranscript, { type: 'compaction_start' }, 9000),
  { type: 'compaction_end' }, 10000);
const measured = measuredCompactionAfter(unmeasured, 19000);
assert.equal(measured.lastCompaction?.after, 19000);
assert.equal(measured.activityHistory?.at(-1)?.after, 19000);
assert.equal(measuredCompactionAfter(unmeasured, Number.NaN), unmeasured, 'invalid measurement ignored');
const aborted = applyEvent(applyEvent(emptyTranscript, { type: 'compaction_start' }, 1000),
  { type: 'compaction_end', aborted: true }, 1900);
assert.equal(aborted.lastCompaction?.aborted, true);
const compactionReplay = [{ type: 'compaction_start' }, { type: 'compaction_end' }];
const refreshed = withLive(keepLive(emptyTranscript, measured), compactionReplay);
assert.equal(refreshed.lastCompaction, measured.lastCompaction, 'history replay preserves the measured compact duration and context');
assert.equal(refreshed.activityHistory, measured.activityHistory, 'history replay does not duplicate activity');
const active = applyEvent(measured, compactionReplay[0], 10500);
const resynced = withLive(keepLive(emptyTranscript, active), [...compactionReplay, compactionReplay[0]]);
assert.equal(resynced.compactionStartedAt, 10500, 'an older replay end does not erase the actual active timestamp');
const resumed = withLive(emptyTranscript, compactionReplay.slice(0, 1));
assert.equal(chatActivity(resumed)?.phase, 'compacting');
assert.equal(resumed.compactionStartedAt, undefined, 'an unobserved start has no duration');
assert.equal(applyEvent(resumed, compactionReplay[1], 10100).lastCompaction, undefined);
const turnReplay = withLive(keepLive(emptyTranscript, end), [{ type: 'agent_start' }, { type: 'agent_end' }]);
assert.equal(turnReplay.lastTurn, end.lastTurn, 'history replay preserves the observed turn time');
assert.equal(turnReplay.activityHistory, end.activityHistory);
console.log('activity: ok');
