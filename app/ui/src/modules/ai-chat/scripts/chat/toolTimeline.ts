// One source of truth for the composer activity dock. Live tool events carry
// measured durations; persisted Pi messages preserve history after a reload,
// but do not invent timings that were never recorded.
import { blocks, resultText, type Message, type ToolRun, type Transcript } from './transcript.ts';

export type ToolTimelineEntry = {
  id: string;
  run: ToolRun;
  status: ToolRun['status'] | 'unknown';
  durationMs: number | null;
  historical: boolean;
};

export const toolDuration = (run: ToolRun, now: number): number | null =>
  run.startedAt === undefined ? null : Math.max(0, (run.endedAt ?? now) - run.startedAt);

const fromMessages = (messages: Message[]): Map<string, ToolTimelineEntry> => {
  const entries = new Map<string, ToolTimelineEntry>();
  for (const message of messages) {
    if (message.role === 'assistant') {
      for (const block of blocks(message)) {
        if (block.type !== 'toolCall' || !block.id) continue;
        entries.set(block.id, {
          id: block.id,
          run: { name: block.name, args: block.arguments, status: 'done', output: '' },
          status: 'unknown', durationMs: null, historical: true,
        });
      }
    }
    if (message.role !== 'toolResult' || !message.toolCallId) continue;
    const found = entries.get(message.toolCallId);
    if (!found) continue;
    const status = message.isError ? 'error' : 'done';
    entries.set(found.id, { ...found,
      status,
      run: { ...found.run, status, output: resultText(message) },
    });
  }
  return entries;
};

// A running tool updates its fractional seconds four times per second. Cache
// historical message parsing by immutable message-array identity so a long
// conversation is not rescanned on every timer tick.
const messageHistory = new WeakMap<Message[], Map<string, ToolTimelineEntry>>();
const cachedMessages = (messages: Message[]) => {
  let rows = messageHistory.get(messages);
  if (!rows) {
    rows = fromMessages(messages);
    messageHistory.set(messages, rows);
  }
  return rows;
};

export function toolTimeline(transcript: Transcript, now: number, limit = 60) {
  const entries = new Map(cachedMessages(transcript.messages));
  for (const [id, run] of Object.entries(transcript.tools)) {
    // A live event takes precedence over a history placeholder and includes
    // the authoritative start/end timestamps for this mounted session.
    entries.set(id, { id, run, status: run.status,
      durationMs: toolDuration(run, now), historical: false });
  }
  const recent = [...entries.values()].slice(-Math.max(1, limit));
  const active = [...Object.entries(transcript.tools)]
    .filter(([, run]) => run.status === 'running')
    .map(([id, run]) => ({ id, run, status: run.status, durationMs: toolDuration(run, now), historical: false }) as ToolTimelineEntry);
  const primary = active[active.length - 1] ?? null;
  const lastCompleted = [...recent].reverse().find(item => item.status === 'done' || item.status === 'error') ?? null;
  const turnElapsedMs = transcript.busy && transcript.startedAt !== undefined
    ? Math.max(0, now - transcript.startedAt)
    : !transcript.busy ? transcript.lastTurn?.ms ?? null : null;
  return { recent, active, primary, lastCompleted, turnElapsedMs };
}
