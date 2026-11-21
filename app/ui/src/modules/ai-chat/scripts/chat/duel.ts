// Model duel (crate …/chat/duel.rs): each contestant is a chat in its own
// worktree. Its first message waits here until that chat's Pi is up: then
// the contestant's model is set and the ask goes.
import { parseDiff } from './checkpoints.ts';

export interface DuelStart { text: string; provider: string; modelId: string }
const pending = new Map<string, DuelStart>();

export const queueDuel = (chatId: string, start: DuelStart) => pending.set(chatId, start);
export function takeDuel(chatId: string): DuelStart | undefined {
  const start = pending.get(chatId);
  pending.delete(chatId);
  return start;
}

/** A contestant's folder: inside vesper's duels. */
export const isDuelFolder = (folder: string | null | undefined) => !!folder && /[\\/]duels[\\/][^\\/]+-\d+[\\/]\d+([\\/]|$)/.test(folder);

/** How much a contestant changed: files, lines added, lines removed. */
export function stats(diff: string) {
  const files = parseDiff(diff);
  const lines = files.flatMap(f => f.hunks.flatMap(h => h.lines));
  return { files: files.length, added: lines.filter(l => l.startsWith('+')).length, removed: lines.filter(l => l.startsWith('-')).length };
}
