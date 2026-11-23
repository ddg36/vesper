// Preserve the DOM and component state of completed chat rows during streaming.
// Unlike scroll virtualization, memoization never unmounts offscreen replies.
import type { ComponentChildren } from 'preact';
import type { Message } from './transcript.ts';

export interface TranscriptRowRenderInputs {
  render: () => ComponentChildren;
  message: Message;
  chatId?: string;
  language: string;
  live: boolean;
  busy: boolean;
  toolRuns: unknown;
  results: unknown;
  generated: unknown;
  models: unknown;
  ghosts: unknown;
  cast: unknown;
  checkpointVersion: unknown;
  lastReply: boolean;
  thinkingOpen?: boolean;
  toolsOpen?: boolean;
  expandRedraw?: number;
  openedMedia: number | null;
  lastCompaction: unknown;
}

export function sameTranscriptRowRenderInputs(a: TranscriptRowRenderInputs, b: TranscriptRowRenderInputs): boolean {
  // Character attribution and image/picture tools depend on external state;
  // keep those rows live rather than retaining old event handlers.
  if (a.cast || b.cast || a.message.role === 'custom' || b.message.role === 'custom') return false;
  const hasMedia = (message: Message) => Array.isArray(message.content) &&
    message.content.some(block => ['image', 'video', 'audio'].includes(block.type));
  if (hasMedia(a.message) || hasMedia(b.message)) return false;
  return a.message === b.message && a.chatId === b.chatId && a.language === b.language &&
    a.live === b.live && a.busy === b.busy &&
    a.toolRuns === b.toolRuns && a.results === b.results &&
    a.generated === b.generated && a.models === b.models && a.ghosts === b.ghosts &&
    a.checkpointVersion === b.checkpointVersion && a.lastReply === b.lastReply &&
    a.thinkingOpen === b.thinkingOpen && a.toolsOpen === b.toolsOpen &&
    a.expandRedraw === b.expandRedraw && a.openedMedia === b.openedMedia &&
    a.lastCompaction === b.lastCompaction;
}
