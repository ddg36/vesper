// Position-based transcript culling. Only rows near the viewport are mounted.
// Estimated heights preserve scroll range; measured heights refine it as rows appear.
import { blocks, type Message } from './transcript.ts';

export const TRANSCRIPT_OVERSCAN_PX = 700;
export const TRANSCRIPT_ROW_GAP_PX = 12;

export function estimatedRowHeight(message: Message, columns = 70): number {
  let chars = 0;
  let breaks = 0;
  let images = 0;
  let toolCalls = 0;
  for (const block of blocks(message)) {
    if (block.type === 'text' || block.type === 'thinking') {
      const text = block.type === 'text' ? block.text : block.thinking;
      chars += text.length;
      breaks += text.split('\n').length - 1;
    } else if (block.type === 'image' || block.type === 'video') images++;
    else if (block.type === 'toolCall') toolCalls++;
  }
  if (message.role === 'bashExecution') chars += message.output?.length ?? 0;
  if (message.role === 'compactionSummary' || message.role === 'branchSummary') chars += message.summary?.length ?? 0;
  // Long lines wrap, and explicit newlines add vertical space.
  return Math.max(84, 76 + (Math.ceil(chars / Math.max(24, columns)) + breaks) * 22 + images * 280 + toolCalls * 100);
}

/** The last offset includes the final row's gap, matching the CSS margin. */
export function rowOffsets(heights: readonly number[], gap = TRANSCRIPT_ROW_GAP_PX): number[] {
  const offsets = [0];
  for (const height of heights) offsets.push(offsets[offsets.length - 1] + Math.max(1, height) + gap);
  return offsets;
}

export interface VisibleRows { start: number; end: number; before: number; after: number }

/** Binary searches work even for very long chats: O(log n), not a DOM scan. */
export function visibleRows(offsets: readonly number[], top: number, viewport: number, overscan = TRANSCRIPT_OVERSCAN_PX): VisibleRows {
  const n = offsets.length - 1;
  if (n <= 0) return { start: 0, end: 0, before: 0, after: 0 };
  const from = Math.max(0, top - overscan);
  const to = Math.max(from + 1, top + Math.max(1, viewport) + overscan);
  let lo = 0, hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid + 1] <= from) lo = mid + 1;
    else hi = mid;
  }
  const start = Math.min(n - 1, lo);
  lo = start;
  hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid] < to) lo = mid + 1;
    else hi = mid;
  }
  const end = Math.min(n, Math.max(start + 1, lo));
  return { start, end, before: offsets[start], after: offsets[n] - offsets[end] };
}
