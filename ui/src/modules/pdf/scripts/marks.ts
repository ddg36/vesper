// Where the model's `**marks**` fall in the page's ORIGINAL text, so they can
// be painted over the PDF. The answer may differ in whitespace only: two
// pointers walk the non-space characters; any other difference means the
// model changed the text, and nothing is marked (better none than wrong ones).

const space = (c: string | undefined) => c !== undefined && /\s/.test(c);

export type Range = [number, number];

export function markedRanges(original: string, marked: string): Range[] {
  const ranges: Range[] = [];
  let i = 0;
  let j = 0;
  let inside = false;
  let start = 0;
  while (j < marked.length) {
    if (marked[j] === '*' && marked[j + 1] === '*') {
      if (inside) {
        if (i > start) ranges.push([start, i]);
        inside = false;
      } else {
        let k = i;
        while (k < original.length && space(original[k])) k++;
        start = k;
        inside = true;
      }
      j += 2;
      continue;
    }
    const m = marked[j];
    const o = original[i];
    if (o === undefined) break;
    if (m === o) { i++; j++; continue; }
    if (space(m)) { j++; continue; }
    if (space(o)) { i++; continue; }
    return [];
  }
  if (inside && i > start) ranges.push([start, i]);
  return merge(ranges);
}

function merge(ranges: Range[]): Range[] {
  const out: Range[] = [];
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** One text item of the page (starting at `from` in the page's text) cut into marked / plain pieces. */
export function pieces(text: string, from: number, ranges: Range[]): { text: string; marked: boolean }[] {
  const to = from + text.length;
  const own = ranges.filter(([a, b]) => b > from && a < to).map(([a, b]) => [Math.max(a, from) - from, Math.min(b, to) - from] as Range);
  if (!own.length) return [{ text, marked: false }];
  const out: { text: string; marked: boolean }[] = [];
  let at = 0;
  for (const [a, b] of own) {
    if (a > at) out.push({ text: text.slice(at, a), marked: false });
    out.push({ text: text.slice(a, b), marked: true });
    at = b;
  }
  if (at < text.length) out.push({ text: text.slice(at), marked: false });
  return out;
}
