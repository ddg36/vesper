// A blueprint's edits: exact text replacements on files under ui/, the shape
// of an agent's Edit. `applyEdits` is shared with the dev server's plugin
// (dev/blueprints.ts); `toEdits` turns a file as edited in the Code tool
// back into the fewest edits that each match the original exactly once.

export interface Edit { file: string; old: string; new: string }

/** Where `needle` appears, overlapping ones too: "x\nx" is twice in
 *  "x\nx\nx", and replacing the first would be a guess. */
export function occurrences(hay: string, needle: string): number {
  if (!needle) return 0;
  let n = 0;
  for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + 1)) n++;
  return n;
}

/** The edits for one file applied in order; an edit that does not match
 *  exactly once is reported, not applied. */
export function applyEdits(code: string, file: string, edits: Edit[]): { code: string; conflicts: string[] } {
  const conflicts: string[] = [];
  edits.forEach((edit, i) => {
    if (edit.file !== file) return;
    const count = occurrences(code, edit.old);
    if (count !== 1) {
      conflicts.push(`edit ${i + 1} on ${file}: its old text ${count ? `appears ${count} times` : 'is not there any more'}`);
      return;
    }
    code = code.replace(edit.old, () => edit.new);
  });
  return { code, conflicts };
}

export interface Hunk { a0: number; a1: number; b0: number; b1: number }

/** Where two texts differ, line by line: 0-based [a0, a1) of `a` became
 *  [b0, b1) of `b` (the Canvas's suggest mode shows each one). */
export function lineHunks(a: string, b: string): Hunk[] {
  if (a === b) return [];
  const A = a.split('\n'), B = b.split('\n');
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  return hunks(A.slice(s, A.length - e), B.slice(s, B.length - e), s);
}

// ponytail: LCS table on the lines between the common prefix and suffix;
// past ~4M cells the middle becomes one hunk (Myers if that ever matters).
function hunks(A: string[], B: string[], off: number): Hunk[] {
  const n = A.length, m = B.length;
  if (!n || !m || n * m > 4_000_000) return n || m ? [{ a0: off, a1: off + n, b0: off, b1: off + m }] : [];
  const w = m + 1;
  const L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    L[i * w + j] = A[i] === B[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
  }
  const out: Hunk[] = [];
  let i = 0, j = 0, open: Hunk | null = null;
  const close = () => { if (open) { out.push(open); open = null; } };
  while (i < n || j < m) {
    if (i < n && j < m && A[i] === B[j]) { close(); i++; j++; continue; }
    open ??= { a0: off + i, a1: off + i, b0: off + j, b1: off + j };
    if (j < m && (i === n || L[i * w + j + 1] >= L[(i + 1) * w + j])) { j++; open.b1 = off + j; }
    else { i++; open.a1 = off + i; }
  }
  close();
  return out;
}

const count = occurrences;

/** The file edited from `a` to `b` as blueprint edits. Each edit's `old`
 *  is grown with the lines around it until it appears once in `a`. */
export function toEdits(file: string, a: string, b: string): Edit[] {
  if (a === b || !a) return [];
  const A = a.split('\n'), B = b.split('\n');
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  const raw = hunks(A.slice(s, A.length - e), B.slice(s, B.length - e), s);

  // A removal keeps a neighbour line in its old text: it takes the line
  // break with it, which a text made of whole lines cannot say alone.
  const grow = (h: Hunk) => {
    let c0 = h.a0, c1 = h.a1;
    const enough = () => count(a, A.slice(c0, c1).join('\n')) === 1 && (h.b0 < h.b1 || c0 < h.a0 || c1 > h.a1);
    while (!enough() && (c0 > 0 || c1 < A.length)) {
      if (c0 > 0) c0--;
      if (c1 < A.length) c1++;
    }
    return { ...h, c0, c1 };
  };
  const grown = raw.map(grow);
  const merged: typeof grown = [];
  for (const h of grown) {
    const last = merged[merged.length - 1];
    if (last && h.c0 <= last.c1) Object.assign(last, { a1: h.a1, b1: h.b1, c1: Math.max(last.c1, h.c1) });
    else merged.push({ ...h });
  }
  const edit = (h: (typeof grown)[number]): Edit => ({
    file,
    old: A.slice(h.c0, h.c1).join('\n'),
    new: [...A.slice(h.c0, h.a0), ...B.slice(h.b0, h.b1), ...A.slice(h.a1, h.c1)].join('\n'),
  });
  const edits = merged.map(edit);
  if (applyEdits(a, file, edits).code === b) return edits;
  // An earlier edit's new text repeated a later one's old text: one edit.
  const first = merged[0], last = merged[merged.length - 1];
  return [edit(grow({ a0: first.a0, a1: last.a1, b0: first.b0, b1: last.b1 }))];
}
