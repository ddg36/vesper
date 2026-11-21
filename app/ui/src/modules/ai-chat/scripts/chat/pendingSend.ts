// The first turn may take time to wake Pi. Keep a local message visible until
// a matching real user message arrives from the authoritative transcript.
import type { Message } from './transcript.ts';

export type PendingSendPhase = 'transcribing' | 'preparing' | 'connecting' | 'sending' | 'waiting' | 'failed';
export interface PendingSend {
  id: number;
  text: string;
  phase: PendingSendPhase;
  /** User messages already visible when the send was initiated. */
  userCount: number;
  error?: string;
  /** Voice sends can retry their original WAV in the browser. */
  source?: 'voice';
  /** Actual engine confirmed by the preflight, not a guessed model. */
  model?: string | null;
  voiceProfile?: 'accurate' | 'fast';
  voiceLocale?: string;
}

const messageText = (message: Message) => typeof message.content === 'string'
  ? message.content
  : message.content.filter(b => b.type === 'text').map(b => b.text).join('\n');
const normalized = (text: string) => text.trim().replace(/\s+/g, ' ');

/** Never mistake an older message or a matching assistant reply for delivery. */
export function pendingDelivered(pending: PendingSend | null, messages: Message[]): boolean {
  if (!pending || ['transcribing', 'preparing', 'failed'].includes(pending.phase)) return false;
  const users = messages.filter(message => message.role === 'user');
  if (users.length <= pending.userCount) return false;
  const wanted = normalized(pending.text);
  return users.slice(pending.userCount).some(message => {
    const actual = normalized(messageText(message));
    return !wanted || actual === wanted || actual.startsWith(wanted + ' ') || actual.startsWith(wanted + '\n');
  });
}
