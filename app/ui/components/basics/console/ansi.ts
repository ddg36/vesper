// The ANSI escapes in what a command wrote: SGR codes (bold, dim, italic,
// underline, the 16 colors) become styled runs; every other escape (cursor
// moves, clears, links) is dropped, so the text never shows `[1m`.

export interface Run { text: string; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean; color?: number }

const ESCAPE = /\x1b\[([0-9;?]*)([A-Za-z])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;

/** A lone `\r` sends the cursor back to the line's start (progress bars):
 *  each line keeps what was written last. */
// ponytail: keeps the last non-empty rewrite whole, not a char-by-char overwrite; enough for bars that redraw the full line.
export const carriage = (text: string) => (text.includes('\r')
  ? text.replace(/\r\n/g, '\n').split('\n').map(line => line.split('\r').filter(Boolean).pop() ?? '').join('\n')
  : text);

export function ansi(raw: string): Run[] {
  const text = carriage(raw);
  const runs: Run[] = [];
  let style: Omit<Run, 'text'> = {};
  let last = 0;
  for (const m of text.matchAll(ESCAPE)) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), ...style });
    last = m.index + m[0].length;
    if (m[2] !== 'm') continue;
    const codes = m[1] ? m[1].split(';').map(Number) : [0];
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) style = {};
      else if (c === 1) style = { ...style, bold: true };
      else if (c === 2) style = { ...style, dim: true };
      else if (c === 3) style = { ...style, italic: true };
      else if (c === 4) style = { ...style, underline: true };
      else if (c === 22) style = { ...style, bold: false, dim: false };
      else if (c === 23) style = { ...style, italic: false };
      else if (c === 24) style = { ...style, underline: false };
      else if (c >= 30 && c <= 37) style = { ...style, color: c - 30 };
      else if (c >= 90 && c <= 97) style = { ...style, color: c - 82 };
      else if (c === 39) style = { ...style, color: undefined };
      // ponytail: 256 colors keep only the first 16, truecolor is dropped; map them when a tool needs it.
      else if (c === 38 || c === 48) {
        if (c === 38 && codes[i + 1] === 5 && codes[i + 2] < 16) style = { ...style, color: codes[i + 2] };
        i += codes[i + 1] === 5 ? 2 : 4;
      }
    }
  }
  if (last < text.length) runs.push({ text: text.slice(last), ...style });
  return runs;
}

export const plain = (text: string) => carriage(text).replace(ESCAPE, '');
