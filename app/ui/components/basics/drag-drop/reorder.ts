// The pure side of drag and drop: which files a zone takes, where a dragged
// item lands, and the list after the move.

/** `accept` as an <input type=file> reads it: mime types (`image/png`,
 *  `image/*`) and extensions (`.json`), comma separated; empty takes all. */
export function accepts(accept: string, file: { name: string; type: string }): boolean {
  const rules = accept.split(',').map(r => r.trim().toLowerCase()).filter(Boolean);
  if (!rules.length) return true;
  const name = file.name.toLowerCase();
  const type = (file.type || '').toLowerCase();
  return rules.some(r => (r.startsWith('.') ? name.endsWith(r) : r.endsWith('/*') ? type.startsWith(r.slice(0, -1)) : type === r));
}

export interface Box { left: number; top: number; width: number; height: number }

/** The item whose center is nearest to the point: works for a column, a row and a grid. */
export function nearest(boxes: Box[], x: number, y: number): number {
  let best = -1;
  let bestDistance = Infinity;
  boxes.forEach((b, i) => {
    const d = (b.left + b.width / 2 - x) ** 2 + (b.top + b.height / 2 - y) ** 2;
    if (d < bestDistance) { bestDistance = d; best = i; }
  });
  return best;
}

/** The list with the item at `from` moved to `to` (both in the old list). */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length || from === to) return next;
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}
