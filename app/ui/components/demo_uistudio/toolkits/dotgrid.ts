// The dot grid's drawing engine (the text whiteboard of a drawing block).
// A grid is rows of characters, a space an empty cell (the dots are drawn
// behind it, never stored). Being plain text is the
// point: a model reads and edits it without vision. Box lines keep their arms
// (up, right, down, left), so lines that meet or cross join by themselves:
// ─ over │ becomes ┼, a line ending on a box side becomes ├. Pure: tested in
// dotgrid.test.ts.

export type Cells = string[][];
export type Pt = { r: number; c: number };
export type Brush = 'box' | string;

export const EMPTY = ' ';
export const toCells = (grid: string): Cells => grid.split('\n').map(row => Array.from(row));
export const toGrid = (cells: Cells) => cells.map(row => row.join('')).join('\n');
const copy = (cells: Cells) => cells.map(row => [...row]);
const inside = (cells: Cells, p: Pt) => p.r >= 0 && p.r < cells.length && p.c >= 0 && p.c < (cells[p.r]?.length ?? 0);

// Arms as bits: up 8, right 4, down 2, left 1.
const UP = 8, RIGHT = 4, DOWN = 2, LEFT = 1;
const ARMS: Record<string, number> = {
  '─': RIGHT | LEFT, '│': UP | DOWN, '┌': RIGHT | DOWN, '┐': DOWN | LEFT, '└': UP | RIGHT, '┘': UP | LEFT,
  '├': UP | RIGHT | DOWN, '┤': UP | DOWN | LEFT, '┬': RIGHT | DOWN | LEFT, '┴': UP | RIGHT | LEFT, '┼': UP | RIGHT | DOWN | LEFT,
};
const BY_ARMS: Record<number, string> = { ...Object.fromEntries(Object.entries(ARMS).map(([ch, a]) => [a, ch])), [UP]: '│', [DOWN]: '│', [RIGHT]: '─', [LEFT]: '─' };

// One drawing's arms, gathered from all its runs before they touch the grid:
// a box's corner gets the arm of both its sides (┌, not ┬). A character on the
// grid cannot remember half an arm, so a line that starts at another line's
// loose end makes a T there, not a corner.
type Arms = Map<string, number>;
function addArms(acc: Arms, p: Pt, arms: number) {
  const key = `${p.r},${p.c}`;
  acc.set(key, (acc.get(key) ?? 0) | arms);
}
/** The gathered arms joined with what each cell already had. */
function applyArms(cells: Cells, acc: Arms): Cells {
  const next = copy(cells);
  for (const [key, arms] of acc) {
    const [r, c] = key.split(',').map(Number);
    if (inside(next, { r, c })) next[r][c] = BY_ARMS[(ARMS[next[r][c]] ?? 0) | arms] ?? '┼';
  }
  return next;
}

function set(cells: Cells, p: Pt, ch: string) {
  if (inside(cells, p)) cells[p.r][p.c] = ch;
}

/** The cells of a straight segment (Bresenham), both ends included. */
export function segment(a: Pt, b: Pt): Pt[] {
  const out: Pt[] = [];
  const dc = Math.abs(b.c - a.c), dr = -Math.abs(b.r - a.r), sc = a.c < b.c ? 1 : -1, sr = a.r < b.r ? 1 : -1;
  let err = dc + dr, { r, c } = a;
  for (;;) {
    out.push({ r, c });
    if (r === b.r && c === b.c) return out;
    const e2 = 2 * err;
    if (e2 >= dr) { err += dr; c += sc; }
    if (e2 <= dc) { err += dc; r += sr; }
  }
}

/** A box line along one row or column: inner cells get both arms, the ends
 *  only the inward one, so they join whatever they touch. */
function boxRun(acc: Arms, a: Pt, b: Pt) {
  if (a.r === b.r) {
    const [from, to] = a.c <= b.c ? [a.c, b.c] : [b.c, a.c];
    for (let c = from; c <= to; c++) addArms(acc, { r: a.r, c }, ((c > from ? LEFT : 0) | (c < to ? RIGHT : 0)) || (RIGHT | LEFT));
  } else {
    const [from, to] = a.r <= b.r ? [a.r, b.r] : [b.r, a.r];
    for (let r = from; r <= to; r++) addArms(acc, { r, c: a.c }, ((r > from ? UP : 0) | (r < to ? DOWN : 0)) || (UP | DOWN));
  }
}

/** A line from a to b. Box brush: straight, or an elbow (along the row
 *  first, then the column) when a and b are not aligned. Any other brush:
 *  that character along the straight segment. */
export function line(cells: Cells, a: Pt, b: Pt, brush: Brush): Cells {
  if (brush !== 'box') {
    const chars = Array.from(brush);
    const next = copy(cells);
    const points = segment(a, b);
    for (let i = 0; i < points.length; i += chars.length) {
      const p = points[i];
      chars.forEach((ch, offset) => set(next, { r: p.r, c: p.c + offset }, ch));
    }
    return next;
  }
  const acc: Arms = new Map();
  if (a.r === b.r || a.c === b.c) boxRun(acc, a, b);
  else { const elbow = { r: a.r, c: b.c }; boxRun(acc, a, elbow); boxRun(acc, elbow, b); }
  return applyArms(cells, acc);
}

/** A line that ends in an arrow head pointing where it went. */
export function arrow(cells: Cells, a: Pt, b: Pt, brush: Brush): Cells {
  const next = line(cells, a, b, brush);
  if (a.r === b.r && a.c === b.c) return next;
  const from = brush === 'box' && a.r !== b.r && a.c !== b.c ? { r: a.r, c: b.c } : a;
  const head = b.r === from.r ? (b.c > from.c ? '→' : '←') : b.r > from.r ? '↓' : '↑';
  set(next, b, head);
  return next;
}

/** A rectangle's outline with corners a and b. */
export function rect(cells: Cells, a: Pt, b: Pt, brush: Brush): Cells {
  const top = Math.min(a.r, b.r), bottom = Math.max(a.r, b.r), left = Math.min(a.c, b.c), right = Math.max(a.c, b.c);
  if (top === bottom || left === right) return line(cells, a, b, brush);
  const sides = [[{ r: top, c: left }, { r: top, c: right }], [{ r: bottom, c: left }, { r: bottom, c: right }],
    [{ r: top, c: left }, { r: bottom, c: left }], [{ r: top, c: right }, { r: bottom, c: right }]] as [Pt, Pt][];
  if (brush !== 'box') return sides.reduce((next, [p, q]) => line(next, p, q, brush), cells);
  const acc: Arms = new Map();
  for (const [p, q] of sides) boxRun(acc, p, q);
  return applyArms(cells, acc);
}

/** Every cell of the region between a and b takes ch. */
export function fillRegion(cells: Cells, a: Pt, b: Pt, ch: string): Cells {
  const next = copy(cells);
  for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++)
    for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) set(next, { r, c }, ch);
  return next;
}

/** Every cell of the region between a and b emptied. */
export const erase = (cells: Cells, a: Pt, b: Pt) => fillRegion(cells, a, b, EMPTY);

/** A point kept inside the grid. */
export const clamp = (cells: Cells, p: Pt): Pt => ({
  r: Math.max(0, Math.min(cells.length - 1, p.r)), c: Math.max(0, Math.min((cells[0]?.length ?? 1) - 1, p.c)),
});

/** What the region between a and b holds, as rows of text. */
export function region(cells: Cells, a: Pt, b: Pt): string {
  const rows: string[] = [];
  for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) rows.push((cells[r] ?? []).slice(Math.min(a.c, b.c), Math.max(a.c, b.c) + 1).join(''));
  return rows.join('\n');
}

/** The region between a and b moved by (dr, dc): it leaves empty cells behind
 *  and covers what it lands on; what falls off the grid is lost. */
export function move(cells: Cells, a: Pt, b: Pt, dr: number, dc: number): Cells {
  const piece = toCells(region(cells, a, b)), top = Math.min(a.r, b.r), left = Math.min(a.c, b.c);
  const next = erase(cells, a, b);
  piece.forEach((row, r) => row.forEach((ch, c) => set(next, { r: top + r + dr, c: left + c + dc }, ch)));
  return next;
}

/** The connected cells holding what p holds (up, down, left, right) take ch. */
export function fill(cells: Cells, p: Pt, ch: string): Cells {
  if (!inside(cells, p)) return cells;
  const from = cells[p.r][p.c];
  if (from === ch) return cells;
  const next = copy(cells);
  const stack = [p];
  while (stack.length) {
    const q = stack.pop()!;
    if (!inside(next, q) || next[q.r][q.c] !== from) continue;
    next[q.r][q.c] = ch;
    stack.push({ r: q.r + 1, c: q.c }, { r: q.r - 1, c: q.c }, { r: q.r, c: q.c + 1 }, { r: q.r, c: q.c - 1 });
  }
  return next;
}

/** A pen stroke follows the selected brush. Box ink joins with adjacent box lines. */
export const stamp = (cells: Cells, a: Pt, b: Pt, brush: Brush) => line(cells, a, b, brush);

/** Clear only the cells touched by a pen stroke, including fast pointer movements. */
export function eraseStroke(cells: Cells, a: Pt, b: Pt): Cells {
  const next = copy(cells);
  for (const p of segment(a, b)) set(next, p, EMPTY);
  return next;
}



/** A grid of rows × columns keeping what fits; new cells are dots. */
export function resize(cells: Cells, rows: number, columns: number): Cells {
  return Array.from({ length: rows }, (_, r) => Array.from({ length: columns }, (_, c) => cells[r]?.[c] ?? EMPTY));
}

/** The box around what is drawn (both ends included); null for a blank grid. */
export type Box = { top: number; left: number; bottom: number; right: number };
export function extent(cells: Cells): Box | null {
  let top = Infinity, bottom = -1, left = Infinity, right = -1;
  cells.forEach((row, r) => row.forEach((ch, c) => {
    if (ch === EMPTY) return;
    top = Math.min(top, r); bottom = Math.max(bottom, r); left = Math.min(left, c); right = Math.max(right, c);
  }));
  return bottom < 0 ? null : { top, left, bottom, right };
}

/** What is drawn, cropped, with `margin` empty cells around it (it may reach past the grid edge), and where its
 *  first cell sat on the grid; null for a blank grid. */
export function cropAt(grid: string, margin = 1): { rows: string[]; top: number; left: number } | null {
  const cells = toCells(grid), box = extent(cells);
  if (!box) return null;
  const top = box.top - margin, left = box.left - margin;
  return {
    top, left,
    rows: Array.from({ length: box.bottom - box.top + 1 + 2 * margin }, (_, i) =>
      Array.from({ length: box.right - box.left + 1 + 2 * margin }, (_, j) => cells[top + i]?.[left + j] ?? EMPTY).join('')),
  };
}

/** The drawing's rows cropped to what is drawn, with `margin` empty cells around it; null for a blank grid. */
export const crop = (grid: string, margin = 1): string[] | null => cropAt(grid, margin)?.rows ?? null;

/** Column numbers, one digit per line (so any column reads straight down), for `width` columns from column `left`. */
export function rulerColumns(width: number, left = 0): string[] {
  const places = String(Math.max(left + width - 1, 0)).length;
  return Array.from({ length: places }, (_, k) => Array.from({ length: width }, (_, j) => {
    const digits = String(left + j), d = digits.length - places + k;
    return d >= 0 ? digits[d] : ' ';
  }).join(''));
}

/** Row numbers for `count` rows from row `top`, right-aligned. */
export function rulerRows(count: number, top = 0): string[] {
  const gutter = String(Math.max(top + count - 1, 0)).length;
  return Array.from({ length: count }, (_, i) => String(top + i).padStart(gutter));
}

/** Rows with their coordinates: a header of column numbers and each row's number. `top` and `left` are where the
 *  first row and column sit on the grid. */
export function withRulers(rows: string[], top = 0, left = 0): string {
  const width = Math.max(0, ...rows.map(r => Array.from(r).length));
  const numbers = rulerRows(rows.length, top), pad = ' '.repeat(numbers[0]?.length ?? 1);
  return [...rulerColumns(width, left).map(h => pad + '   ' + h), ...rows.map((row, i) => numbers[i] + ' │ ' + row.trimEnd())].join('\n');
}

/** Text-first drawing exchange format. The grid itself continues to store
 *  spaces: only the copied representation shows a visible character for an
 *  empty cell. This survives whitespace folding and is best viewed inside
 *  the monospaced Markdown fence. Choose a marker that is NOT in the drawing so a real middot (or
 *  other dot) painted by the user is never mistaken for an empty cell.
 *  Preserve the entire row/column geometry (including blank borders), so
 *  copying back into a grid of the same size is lossless even for drawings
 *  touching an edge. Plain code fences work for text-only LLMs. */
const EMPTY_MARKERS = ['·', '∙', '⋅', '⸱', '∘', '◦', '⠂', '⸰', '⁖'];
export function toDotMarkdown(grid: string): string | null {
  if (!extent(toCells(grid))) return null;
  const marker = EMPTY_MARKERS.find(ch => !grid.includes(ch)) ??
    Array.from({ length: 6400 }, (_, i) => String.fromCodePoint(0xe000 + i)).find(ch => !grid.includes(ch));
  if (!marker) return null;
  const visible = grid.split('\n').map(row => row.replaceAll(' ', marker));
  // Keep Markdown readable even if somebody types literal ``` in the grid.
  const longest = Math.max(0, ...visible.flatMap(row => [...row.matchAll(/`+/g)].map(m => m[0].length)));
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `Vesper Grid (${marker} = empty cell)\n${fence}text\n${visible.join('\n')}\n${fence}`;
}

/** Reimport only clearly labeled Vesper drawings. An ordinary paste containing
 *  dots is literal text and never silently changes the person's brush marks.
 *  Marked content can be pasted back after sharing it with a text-only model.
 */
export function fromDotMarkdown(text: string): string | null {
  const found = /^Vesper Grid \(([^\r\n]) = empty cell\)\r?\n(`{3,})text\r?\n([\s\S]*?)\r?\n\2\s*$/.exec(text);
  if (!found) return null;
  const [, marker, , payload] = found;
  if (!EMPTY_MARKERS.includes(marker) && !(marker.codePointAt(0)! >= 0xe000 && marker.codePointAt(0)! < 0xf900)) return null;
  const rows = payload.replace(/\r\n/g, '\n').split('\n');
  const width = Array.from(rows[0]).length;
  if (!width || rows.some(row => Array.from(row).length !== width)) return null;
  return rows.map(row => row.replaceAll(marker, ' ')).join('\n');
}

/** Paste a rectangular drawing at the caret's grid cell, keeping the real
 *  rows/columns instead of flattening newlines as ordinary typing does. */
export function pasteGrid(grid: string, at: number, drawing: string): string {
  const start = grid.slice(0, at);
  const row = start.split('\n').length - 1;
  const col = Array.from(start.slice(start.lastIndexOf('\n') + 1)).length;
  const dest = toCells(grid);
  toCells(drawing).forEach((line, dr) => line.forEach((ch, dc) => {
    if (dest[row + dr]?.[col + dc] !== undefined) dest[row + dr][col + dc] = ch;
  }));
  return toGrid(dest);
}

/** The drawing as a markdown code block, without trailing space or empty rows around it. */
export function toMarkdown(grid: string): string {
  const rows = grid.split('\n').map(row => row.trimEnd());
  while (rows.length && !rows[rows.length - 1]) rows.pop();
  while (rows.length && !rows[0]) rows.shift();
  return '```text\n' + rows.join('\n') + '\n```';
}

// Textures for a selected region. Each follows one rule, and the drag gives
// it a direction: a gradient starts light where the selection started. A ramp
// runs from empty to full; ' ░▒▓█' unless the person gives their own (' .:*#').
export const RAMP = ' ░▒▓█';
export const TEXTURES = ['grad_h', 'grad_v', 'radial', 'halftone', 'checker', 'hatch', 'bricks', 'waves'] as const;
export type Texture = (typeof TEXTURES)[number];
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

/** The region between a and b in `kind`, over whatever was there. */
export function texture(cells: Cells, a: Pt, b: Pt, kind: Texture, ramp = RAMP, only?: Mask): Cells {
  const steps = Array.from(ramp.length > 1 ? ramp : RAMP), full = steps[steps.length - 1], none = steps[0];
  const top = Math.min(a.r, b.r), left = Math.min(a.c, b.c), rows = Math.abs(b.r - a.r) + 1, cols = Math.abs(b.c - a.c) + 1;
  // 0 at the start of the drag, 1 at its end, per axis.
  const along = (x: number, from: number, to: number) => (from === to ? 0 : (x - from) / (to - from));
  const tone = (level: number) => steps[Math.round(Math.max(0, Math.min(1, level)) * (steps.length - 1))];
  if (kind === 'bricks') {
    const acc: Arms = new Map();
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = { r: top + r, c: left + c };
        if (r % 2 === 0) addArms(acc, p, (c > 0 ? LEFT : 0) | (c < cols - 1 ? RIGHT : 0));
        // A joint every 8 columns, the next course's half a brick over; never on the edge.
        else if ((c + (r % 4 === 1 ? 6 : 2)) % 8 === 0) {
          addArms(acc, p, UP | DOWN);
          addArms(acc, { r: p.r - 1, c: p.c }, DOWN);
          if (r < rows - 1) addArms(acc, { r: p.r + 1, c: p.c }, UP);
        }
      }
    }
    if (only) for (const k of [...acc.keys()]) if (!only.has(k)) acc.delete(k);
    return applyArms(only ? fillMask(cells, only, EMPTY) : erase(cells, a, b), acc);
  }
  const next = copy(cells);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const p = { r: top + r, c: left + c };
      if (only && !only.has(`${p.r},${p.c}`)) continue;
      const u = along(p.c, a.c, b.c), v = along(p.r, a.r, b.r);
      let ch: string;
      if (kind === 'grad_h') ch = tone(u);
      else if (kind === 'grad_v') ch = tone(v);
      else if (kind === 'radial') {
        // An ellipse that fills the region: solid at its center, empty at its rim.
        const dx = (c - (cols - 1) / 2) / (cols / 2), dy = (r - (rows - 1) / 2) / (rows / 2);
        ch = tone(1 - Math.hypot(dx, dy));
      } else if (kind === 'halftone') ch = u * 16 > BAYER[r % 4][c % 4] + 0.5 ? full : none;
      // Cells are about twice as tall as wide: two columns make a square.
      else if (kind === 'checker') ch = (Math.floor(c / 2) + r) % 2 ? none : full;
      else if (kind === 'hatch') ch = (c + r) % 4 === 0 ? '╱' : none;
      else ch = tone((Math.sin((c / cols) * Math.PI * 4 + r * 0.9) + 1) / 2);
      set(next, p, ch);
    }
  }
  return next;
}

/** The region between a and b filled by repeating a pattern along each row. */
export function pattern(cells: Cells, a: Pt, b: Pt, text: string): Cells {
  const chars = Array.from(text.replace(/[\r\n]/g, ''));
  if (!chars.length) return cells;
  const next = copy(cells), left = Math.min(a.c, b.c);
  for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++)
    for (let c = left; c <= Math.max(a.c, b.c); c++) set(next, { r, c }, chars[(c - left) % chars.length]);
  return next;
}

// A selection of any shape: the cells it holds, as "row,col" keys. A drag
// makes a rectangle of them; Shift adds it to what was selected, Ctrl takes
// it away.
export type Mask = Set<string>;
export const maskRect = (a: Pt, b: Pt): Mask => {
  const out: Mask = new Set();
  for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) out.add(`${r},${c}`);
  return out;
};
export function combine(base: Mask, add: Mask, how: 'replace' | 'add' | 'remove'): Mask {
  if (how === 'replace') return add;
  const out = new Set(base);
  for (const k of add) how === 'add' ? out.add(k) : out.delete(k);
  return out;
}
const points = (mask: Mask) => [...mask].map(k => { const [r, c] = k.split(',').map(Number); return { r, c }; });
/** The smallest rectangle around a selection, or null when it is empty. */
export function bounds(mask: Mask): { top: number; left: number; bottom: number; right: number } | null {
  if (!mask.size) return null;
  const ps = points(mask);
  return { top: Math.min(...ps.map(p => p.r)), left: Math.min(...ps.map(p => p.c)), bottom: Math.max(...ps.map(p => p.r)), right: Math.max(...ps.map(p => p.c)) };
}
/** Each row's runs of selected cells: what the lit overlay draws. */
export function runs(mask: Mask): { r: number; c: number; n: number }[] {
  const out: { r: number; c: number; n: number }[] = [];
  const ps = points(mask).sort((p, q) => p.r - q.r || p.c - q.c);
  for (const p of ps) {
    const last = out[out.length - 1];
    if (last && last.r === p.r && last.c + last.n === p.c) last.n++;
    else out.push({ r: p.r, c: p.c, n: 1 });
  }
  return out;
}
/** A selection moved by (dr, dc), what leaves the grid dropped. */
export const shiftMask = (cells: Cells, mask: Mask, dr: number, dc: number): Mask =>
  new Set(points(mask).map(p => ({ r: p.r + dr, c: p.c + dc })).filter(p => inside(cells, p)).map(p => `${p.r},${p.c}`));
export function fillMask(cells: Cells, mask: Mask, ch: string): Cells {
  const next = copy(cells);
  for (const p of points(mask)) set(next, p, ch);
  return next;
}
/** A pattern repeated along each row, counted from the selection's left edge. */
export function patternMask(cells: Cells, mask: Mask, text: string): Cells {
  const chars = Array.from(text.replace(/[\r\n]/g, '')), box = bounds(mask);
  if (!chars.length || !box) return cells;
  const next = copy(cells);
  for (const p of points(mask)) set(next, p, chars[(p.c - box.left) % chars.length]);
  return next;
}
/** What a selection holds, as the rows of its rectangle (unselected cells empty). */
export function maskText(cells: Cells, mask: Mask): string {
  const box = bounds(mask);
  if (!box) return '';
  const rows: string[] = [];
  for (let r = box.top; r <= box.bottom; r++) {
    let row = '';
    for (let c = box.left; c <= box.right; c++) row += mask.has(`${r},${c}`) ? cells[r]?.[c] ?? EMPTY : EMPTY;
    rows.push(row);
  }
  return rows.join('\n');
}
/** The selected cells carried by (dr, dc): they leave empty cells behind. */
export function moveMask(cells: Cells, mask: Mask, dr: number, dc: number): Cells {
  const next = fillMask(cells, mask, EMPTY);
  for (const p of points(mask)) set(next, { r: p.r + dr, c: p.c + dc }, cells[p.r][p.c]);
  return next;
}

/** The magic wand: the cells connected to p (up, down, left, right) holding what p holds. */
export function connected(cells: Cells, p: Pt): Mask {
  const out: Mask = new Set();
  if (!inside(cells, p)) return out;
  const from = cells[p.r][p.c], stack = [p];
  while (stack.length) {
    const q = stack.pop()!, key = `${q.r},${q.c}`;
    if (!inside(cells, q) || out.has(key) || cells[q.r][q.c] !== from) continue;
    out.add(key);
    stack.push({ r: q.r + 1, c: q.c }, { r: q.r - 1, c: q.c }, { r: q.r, c: q.c + 1 }, { r: q.r, c: q.c - 1 });
  }
  return out;
}

/** A stamp (rows of text) laid with its first character at (top, left): its
 *  spaces keep what is under them, and what falls off the grid is dropped
 *  (the same rule as the notes.draw tool). */
export function place(cells: Cells, text: string, top: number, left: number): Cells {
  const next = copy(cells);
  text.split('\n').forEach((row, r) => Array.from(row).forEach((ch, c) => { if (ch !== EMPTY) set(next, { r: top + r, c: left + c }, ch); }));
  return next;
}

/** A dot grid (Aurora's text whiteboard): rows × columns of empty cells.
 *  Stored empty cells are real spaces. The textarea draws guide dots behind
 *  them; the optional text clipboard representation uses visible markers.
 *  Pi's notes.grid tools still read/write ordinary spaces and coordinates. */
export const blankGrid = (rows = 12, columns = 48) => Array.from({ length: rows }, () => ' '.repeat(columns)).join('\n');

/** A drawing block's grid: `cells`, or an older `grid` whose dots were its empty cells. */
export const gridOf = (data: Record<string, any>): string => data.cells ?? (data.grid ? String(data.grid).replaceAll('.', ' ') : blankGrid());

/** Typing on the grid replaces cells, never shifts them; line breaks are
 *  skipped over. Returns the grid and where the caret lands. */
export function gridWrite(grid: string, at: number, text: string): { grid: string; at: number } {
  const cells = grid.split('');
  let i = at;
  for (const ch of Array.from(text.replace(/[\r\n]/g, ''))) {
    while (i < cells.length && cells[i] === '\n') i++;
    if (i >= cells.length) break;
    cells[i++] = ch;
  }
  while (i < cells.length && cells[i] === '\n') i++;
  return { grid: cells.join(''), at: i };
}

/** Erasing empties cells: one before the caret, or a range. */
export function gridErase(grid: string, from: number, to: number): string {
  return grid.split('').map((c, i) => (i >= from && i < to && c !== '\n' ? ' ' : c)).join('');
}

// ---- What a model reads: coordinates, structure, shaded pictures ----

/** A named rectangle of the grid ("header", "menu"), saved with the block. */
export type Region = { name: string; top: number; left: number; rows: number; cols: number };
const regionLine = (r: Region) => `- ${r.name}: row ${r.top}, column ${r.left}, ${r.rows} rows × ${r.cols} columns`;

/** The drawing as a markdown code block with its coordinates, so a model can say "row 5, column 12": rows and
 *  columns are the grid's own (a drawing that starts at row 4 says 4), then the named regions. Null if blank. */
export function textWithCoordinates(grid: string, regions: Region[] = []): string | null {
  const at = cropAt(grid, 0);
  if (!at) return null;
  return '```text\n' + withRulers(at.rows, at.top, at.left) + '\n```' + (regions.length ? '\nRegions:\n' + regions.map(regionLine).join('\n') : '');
}

export type Described = {
  grid: { rows: number; cols: number };
  boxes: { top: number; left: number; rows: number; cols: number; text: string[] }[];
  texts: { row: number; col: number; text: string }[];
  regions: Region[];
};
const EDGE_H = new Set(['─', '┬', '┴', '┼']), EDGE_V = new Set(['│', '├', '┤', '┼']);
const DRAWN = new Set([...Object.keys(ARMS), '█', '▓', '▒', '░', '→', '←', '↑', '↓']);

/** The drawing as structure: its boxes (outlines of box lines, with the text inside each, the innermost box
 *  owning a text), the texts outside any box (words a single space apart are one text), and its regions. */
export function describe(grid: string, regions: Region[] = []): Described {
  const cells = toCells(grid), at = (r: number, c: number) => cells[r]?.[c] ?? EMPTY;
  const rows = cells.length, cols = Math.max(0, ...cells.map(r => r.length));
  const boxes: Described['boxes'] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (at(r, c) !== '┌') continue;
    let right = c + 1;
    while (EDGE_H.has(at(r, right))) right++;
    if (at(r, right) !== '┐') continue;
    let bottom = r + 1;
    while (EDGE_V.has(at(bottom, c)) && EDGE_V.has(at(bottom, right))) bottom++;
    if (at(bottom, c) !== '└' || at(bottom, right) !== '┘') continue;
    if (!Array.from({ length: right - c - 1 }, (_, k) => at(bottom, c + 1 + k)).every(ch => EDGE_H.has(ch))) continue;
    boxes.push({ top: r, left: c, rows: bottom - r + 1, cols: right - c + 1, text: [] });
  }
  const owner = (r: number, c: number) => boxes
    .filter(b => r > b.top && r < b.top + b.rows - 1 && c > b.left && c < b.left + b.cols - 1)
    .sort((x, y) => x.rows * x.cols - y.rows * y.cols)[0];
  const texts: Described['texts'] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = at(r, c);
      if (ch === EMPTY || DRAWN.has(ch)) continue;
      let end = c;
      while (end + 1 < cols && !DRAWN.has(at(r, end + 1)) && !(at(r, end + 1) === EMPTY && (at(r, end + 2) === EMPTY || DRAWN.has(at(r, end + 2)) || end + 2 >= cols))) end++;
      const text = cells[r].slice(c, end + 1).join('').trimEnd(), box = owner(r, c);
      if (box) box.text.push(text); else texts.push({ row: r, col: c, text });
      c = end;
    }
  }
  return { grid: { rows, cols }, boxes, texts, regions };
}

/** A picture's luminance (rows × columns of 0 black … 255 white) as shaded text: the darker a cell, the fuller its
 *  character. Stretched so the darkest cell is the fullest (a thin line still shows), and a faint one is empty. */
export function shade(luminance: number[][], ramp = RAMP): string[] {
  const ink = luminance.map(row => row.map(v => 1 - v / 255));
  const most = Math.max(0.0001, ...ink.flat());
  return ink.map(row => row.map(v => (v / most < 0.12 ? ramp[0] : ramp[Math.round((v / most) * (ramp.length - 1))])).join(''));
}

// ---- Connecting and writing ----

export type Rect = { top: number; left: number; rows: number; cols: number };
const bottomOf = (x: Rect) => x.top + x.rows - 1, rightOf = (x: Rect) => x.left + x.cols - 1;
const midRow = (x: Rect) => x.top + Math.floor((x.rows - 1) / 2), midCol = (x: Rect) => x.left + Math.floor((x.cols - 1) / 2);

/** An arrow from rectangle a to rectangle b: out of the side that faces b and into the side of b that faces a,
 *  in box lines that join (a Z when they are not level). Null when they overlap or touch. */
export function connect(cells: Cells, a: Rect, b: Rect): Cells | null {
  const h = rightOf(a) < b.left - 1 ? 1 : rightOf(b) < a.left - 1 ? -1 : 0;
  const v = bottomOf(a) < b.top - 1 ? 1 : bottomOf(b) < a.top - 1 ? -1 : 0;
  let pts: Pt[], head: string;
  if (h) {
    const from = { r: midRow(a), c: h > 0 ? rightOf(a) + 1 : a.left - 1 }, to = { r: midRow(b), c: h > 0 ? b.left - 1 : rightOf(b) + 1 };
    const mid = Math.floor((from.c + to.c) / 2);
    pts = [from, { r: from.r, c: mid }, { r: to.r, c: mid }, to]; head = h > 0 ? '→' : '←';
  } else if (v) {
    const from = { r: v > 0 ? bottomOf(a) + 1 : a.top - 1, c: midCol(a) }, to = { r: v > 0 ? b.top - 1 : bottomOf(b) + 1, c: midCol(b) };
    const mid = Math.floor((from.r + to.r) / 2);
    pts = [from, { r: mid, c: from.c }, { r: mid, c: to.c }, to]; head = v > 0 ? '↓' : '↑';
  } else return null;
  const acc: Arms = new Map();
  for (let i = 0; i < 3; i++) boxRun(acc, pts[i], pts[i + 1]);
  const next = applyArms(cells, acc);
  set(next, pts[3], head);
  return next;
}

/** Text broken into lines of at most `width` characters, at spaces (a longer word is cut); blank lines stay. */
export function wrap(text: string, width: number): string[] {
  const w = Math.max(1, width), lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      for (; Array.from(word).length > w; word = Array.from(word).slice(w).join('')) {
        if (line) { lines.push(line); line = ''; }
        lines.push(Array.from(word).slice(0, w).join(''));
      }
      if (!line) line = word;
      else if (Array.from(`${line} ${word}`).length <= w) line += ` ${word}`;
      else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}

/** The box emptied and `text` written into it, wrapped to its width; what does not fit is dropped. */
export function writeWrapped(cells: Cells, box: Box, text: string): Cells {
  const next = fillRegion(cells, { r: box.top, c: box.left }, { r: box.bottom, c: box.right }, EMPTY);
  wrap(text, box.right - box.left + 1).slice(0, box.bottom - box.top + 1)
    .forEach((row, i) => Array.from(row).forEach((ch, j) => set(next, { r: box.top + i, c: box.left + j }, ch)));
  return next;
}

/** Ready-made pieces for wireframes: one id each (its name is the label), placed at the selection's corner. */
export const PIECES: [string, string][] = [
  ['button', '┌────────┐\n│ Button │\n└────────┘'],
  ['input', '┌──────────────────┐\n│ Type here…       │\n└──────────────────┘'],
  ['dropdown', '┌──────────────┐\n│ Select     ▾ │\n└──────────────┘'],
  ['checkbox', '[x] Option\n[ ] Option'],
  ['radio', '(•) Option\n( ) Option'],
  ['card', '┌──────────────────┐\n│ Title            │\n├──────────────────┤\n│ Text goes here.  │\n└──────────────────┘'],
  ['table', '┌───────┬───────┬───────┐\n│ Name  │ Role  │ Notes │\n├───────┼───────┼───────┤\n│       │       │       │\n│       │       │       │\n└───────┴───────┴───────┘'],
  ['window', '┌──────────────────────────┐\n│ Title                  × │\n├──────────────────────────┤\n│                          │\n│                          │\n└──────────────────────────┘'],
  ['tabs', '┌───────┬───────┬───────┐\n│ Tab 1 │ Tab 2 │ Tab 3 │\n└───────┴───────┴───────┘'],
  ['list', '• Item\n• Item\n• Item'],
];
