// Suggest mode: the agent's proposal for a file is not applied; each change
// in it waits for the person to take it (✓) or leave it (✕, with a reason
// that goes back to the agent). Pure; the cards are view/canvas/Suggestions.tsx.
import { lineHunks } from '../../../../shared/edits.ts';

export interface Proposal { path: string; text: string; note?: string }

/** One change: lines `from`–`to` (1-based) of the current text give way to
 *  `added`; `to < from` is an insertion before `from`. */
export interface Change { index: number; from: number; to: number; removed: string[]; added: string[] }

export function changesOf(current: string, proposed: string): Change[] {
  const A = current.split('\n'), B = proposed.split('\n');
  return lineHunks(current, proposed).map((h, index) => ({ index, from: h.a0 + 1, to: h.a1, removed: A.slice(h.a0, h.a1), added: B.slice(h.b0, h.b1) }));
}

/** The current text with only the chosen changes of the proposal. */
export function applyChanges(current: string, proposed: string, chosen: Set<number>): string {
  const A = current.split('\n'), B = proposed.split('\n');
  const out: string[] = [];
  let at = 0;
  lineHunks(current, proposed).forEach((h, i) => {
    out.push(...A.slice(at, h.a0), ...(chosen.has(i) ? B.slice(h.b0, h.b1) : A.slice(h.a0, h.a1)));
    at = h.a1;
  });
  out.push(...A.slice(at));
  return out.join('\n');
}

const all = (current: string, proposed: string) => new Set(changesOf(current, proposed).map(c => c.index));

/** Taking one change moves it into the file; the rest keep waiting. */
export function takeChange(current: string, proposed: string, index: number): string {
  return applyChanges(current, proposed, new Set([index]));
}

/** Leaving one change drops it from the proposal; the rest keep waiting. */
export function leaveChange(current: string, proposed: string, index: number): string {
  const keep = all(current, proposed);
  keep.delete(index);
  return applyChanges(current, proposed, keep);
}

/** A change as CodeView's diff: removed lines with their number, then the added ones. */
export function diffText(change: Change): string {
  return [
    ...change.removed.map((line, i) => `${change.from + i} - ${line}`),
    ...change.added.map(line => `  + ${line}`),
  ].join('\n');
}
