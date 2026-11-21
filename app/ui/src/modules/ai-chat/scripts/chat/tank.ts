// The context tank: what the chat's context holds now, what this message
// adds (its text, its files, its images) and how full it would be after,
// against the model's window. Text is weighed at ~4 characters a token and
// images by visionTokens: an estimate to act on before sending, not a count.
import { visionTokens } from './vision.ts';

export const textTokens = (text: string) => Math.ceil(text.length / 4);

export interface Tank {
  now: number;
  adding: number;
  after: number;
  /** after / window, 0..1+; null without a known window. */
  full: number | null;
  level: 'ok' | 'tight' | 'over';
  /** What would help, most useful first. */
  tips: ('combine' | 'drop_files' | 'compact')[];
}

export function tank({ context, window, text, files, images }: { context: number; window?: number; text: string; files: string[]; images: { w: number; h: number }[] }): Tank {
  const imageCost = images.reduce((n, i) => n + visionTokens(i.w, i.h), 0);
  const fileCost = files.reduce((n, f) => n + textTokens(f), 0);
  const adding = textTokens(text) + fileCost + imageCost;
  const after = context + adding;
  const full = window ? after / window : null;
  const level = full === null || full < 0.8 ? 'ok' : full < 1 ? 'tight' : 'over';
  const tips: Tank['tips'] = [];
  if (level !== 'ok') {
    if (images.length > 1) tips.push('combine');
    if (fileCost > adding / 2) tips.push('drop_files');
    if (context > adding) tips.push('compact');
  }
  return { now: context, adding, after, full, level, tips };
}
