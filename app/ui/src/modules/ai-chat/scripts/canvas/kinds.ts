// What the Canvas draws for files that are not a page: a CSV as rows (and
// the columns that are numbers, for a chart) and a `.slides.md` as slides.
// Pure; the drawings are view/canvas/Kinds.tsx.

/** Rows of a CSV: quoted fields may hold commas, quotes ("") and newlines. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(cell => cell.trim()));
}

/** Columns (after the header) whose every value is a number. */
export function numberColumns(rows: string[][]): number[] {
  const [head, ...body] = rows;
  if (!head || !body.length) return [];
  return head.map((_, i) => i).filter(i => body.every(r => r[i] !== undefined && r[i].trim() !== '' && !Number.isNaN(Number(r[i]))));
}

/** A `.slides.md` split on lines that are only `---`. */
export function slidesOf(markdown: string): string[] {
  return markdown.split(/^\s*---\s*$/m).map(s => s.trim()).filter(Boolean);
}
