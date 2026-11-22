// Truthful, event-derived chat phases. Context occupancy is NOT prompt-read progress.
import { blocks, type Transcript } from './transcript.ts';
import { slotWait, type Slot } from './pulse.ts';

export type ChatActivityPhase = 'compacting' | 'tool' | 'prefill' | 'queued' | 'waiting' | 'thinking' | 'generating';

export interface ChatActivityState {
  phase: ChatActivityPhase;
  startedAt?: number;
  promptRead?: { read: number; total: number; pct: number };
  tools?: string[];
}

/** Only a supported slot counter can supply a prefill percentage. */
export function chatActivity(transcript: Transcript, slot?: Slot | null): ChatActivityState | null {
  if (transcript.compacting) return {
    phase: 'compacting', startedAt: transcript.compactionStartedAt ?? transcript.startedAt,
  };
  if (!transcript.busy) return null;

  const tools = Object.values(transcript.tools).filter(run => run.status === 'running').map(run => run.name);
  if (tools.length) return { phase: 'tool', startedAt: transcript.startedAt, tools };

  if (transcript.firstTokenAt) {
    const last = [...transcript.messages].reverse().find(m => m.role === 'assistant' && !m.entryId);
    const lastBlock = last && blocks(last).at(-1);
    return { phase: lastBlock?.type === 'thinking' ? 'thinking' : 'generating', startedAt: transcript.startedAt };
  }

  const wait = slotWait(slot);
  if (wait?.kind === 'reading' && slot?.prompt && Number.isFinite(slot.prompt) &&
      Number.isFinite(slot.read) && slot.read >= 0) {
    return { phase: 'prefill', startedAt: transcript.startedAt,
      promptRead: { read: slot.read, total: slot.prompt, pct: wait.pct } };
  }
  if (wait?.kind === 'queued') return { phase: 'queued', startedAt: transcript.startedAt };
  return { phase: 'waiting', startedAt: transcript.startedAt };
}

export function contextOccupancy(context: number, window?: number) {
  if (!window || window <= 0 || !Number.isFinite(context) || context <= 0) return null;
  return { context, window, pct: Math.min(100, Math.max(0, (100 * context) / window)) };
}
