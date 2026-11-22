// Prevent composer keystrokes from repainting a completed transcript.
// This comparator is intentionally conservative: only ordinary (non-character)
// chat views can be skipped, and every data dependency is checked. Event
// handlers use stable state setters or latest refs for user input.
export interface TranscriptRenderInputs {
  transcript: unknown;
  chatId?: string;
  checkpointVersion?: unknown;
  pending?: unknown;
  contextTokens?: number;
  contextWindow?: number;
  promptSlot?: unknown;
  assistantName?: string;
  canRetryVoice?: boolean;
  models?: unknown;
  ghosts?: unknown;
  expand?: { thinking?: boolean; tools?: boolean; redraw?: number };
  cast?: unknown;
  intro?: unknown;
}

export function sameTranscriptRenderInputs(a: TranscriptRenderInputs, b: TranscriptRenderInputs): boolean {
  // Dynamic characters and stage scenes depend on additional mutable data.
  if (a.cast || b.cast || a.intro || b.intro) return false;
  return a.chatId === b.chatId &&
    a.transcript === b.transcript &&
    a.checkpointVersion === b.checkpointVersion &&
    a.pending === b.pending &&
    a.contextTokens === b.contextTokens &&
    a.contextWindow === b.contextWindow &&
    a.promptSlot === b.promptSlot &&
    a.assistantName === b.assistantName &&
    a.canRetryVoice === b.canRetryVoice &&
    a.models === b.models &&
    a.ghosts === b.ghosts &&
    a.expand?.thinking === b.expand?.thinking &&
    a.expand?.tools === b.expand?.tools &&
    a.expand?.redraw === b.expand?.redraw;
}
