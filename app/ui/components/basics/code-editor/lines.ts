// What the code editor's keys do to the text, as pure functions of the text
// and the selection: each returns the change as a range and its new text
// (so the editor can hand it to the browser and keep its undo), plus where
// the selection lands.

import type { Lang } from './highlight.ts';

export interface Change { from: number; to: number; text: string; start: number; end: number }

export const INDENT = '  ';

/** The whole lines the selection touches: [start of the first, end of the last). */
export function lineSpan(value: string, start: number, end: number): [number, number] {
  const from = value.lastIndexOf('\n', start - 1) + 1;
  const stop = end > start && value[end - 1] === '\n' ? end - 1 : end;
  const nl = value.indexOf('\n', stop);
  return [from, nl === -1 ? value.length : nl];
}

const mapLines = (value: string, start: number, end: number, fn: (line: string) => string): Change => {
  const [from, to] = lineSpan(value, start, end);
  const text = value.slice(from, to).split('\n').map(fn).join('\n');
  return { from, to, text, start: from, end: from + text.length };
};

export function indent(value: string, start: number, end: number): Change {
  if (start === end || !value.slice(start, end).includes('\n')) return { from: start, to: end, text: INDENT, start: start + INDENT.length, end: start + INDENT.length };
  return mapLines(value, start, end, l => (l ? INDENT + l : l));
}

export function outdent(value: string, start: number, end: number): Change {
  const c = mapLines(value, start, end, l => l.replace(/^ {1,2}|^\t/, ''));
  if (start === end) {
    const removed = value.slice(c.from, c.to).length - c.text.length;
    const at = Math.max(c.from, start - removed);
    return { ...c, start: at, end: at };
  }
  return c;
}

const COMMENT: Partial<Record<Lang, [string, string]>> = {
  tsx: ['// ', ''], ts: ['// ', ''], js: ['// ', ''], css: ['/* ', ' */'], md: ['<!-- ', ' -->'], html: ['<!-- ', ' -->'], svg: ['<!-- ', ' -->'],
};

export function toggleComment(value: string, start: number, end: number, lang: Lang): Change | null {
  const marks = COMMENT[lang];
  if (!marks) return null;
  const [open, close] = marks;
  const [from, to] = lineSpan(value, start, end);
  const lines = value.slice(from, to).split('\n');
  const body = lines.filter(l => l.trim());
  const on = body.length > 0 && body.every(l => l.trimStart().startsWith(open.trim()) && (!close || l.trimEnd().endsWith(close.trim())));
  const text = lines.map(l => {
    if (!l.trim()) return l;
    const lead = l.match(/^\s*/)![0];
    if (!on) return `${lead}${open}${l.slice(lead.length)}${close}`;
    let rest = l.slice(lead.length).replace(open.trim() + ' ', '').replace(open.trim(), '');
    if (close) rest = rest.replace(new RegExp(`\\s?${close.trim().replace(/[*]/g, '\\*')}\\s*$`), '');
    return lead + rest;
  }).join('\n');
  return { from, to, text, start: from, end: from + text.length };
}

export function duplicateLines(value: string, start: number, end: number): Change {
  const [from, to] = lineSpan(value, start, end);
  const block = value.slice(from, to);
  const shift = block.length + 1;
  return { from: to, to, text: `\n${block}`, start: start + shift, end: end + shift };
}

export function deleteLines(value: string, start: number, end: number): Change {
  const [from, to] = lineSpan(value, start, end);
  if (to < value.length) return { from, to: to + 1, text: '', start: from, end: from };
  const cut = Math.max(0, from - 1);
  const at = value.lastIndexOf('\n', cut - 1) + 1;
  return { from: cut, to, text: '', start: at, end: at };
}

/** Alt+↑ / Alt+↓: the touched lines swap with the one above or below. */
export function moveLines(value: string, start: number, end: number, dir: -1 | 1): Change | null {
  const [from, to] = lineSpan(value, start, end);
  const block = value.slice(from, to);
  if (dir < 0) {
    if (from === 0) return null;
    const above = value.lastIndexOf('\n', from - 2) + 1;
    const prev = value.slice(above, from - 1);
    return { from: above, to, text: `${block}\n${prev}`, start: start - prev.length - 1, end: end - prev.length - 1 };
  }
  if (to >= value.length) return null;
  const nl = value.indexOf('\n', to + 1);
  const below = nl === -1 ? value.length : nl;
  const next = value.slice(to + 1, below);
  return { from, to: below, text: `${next}\n${block}`, start: start + next.length + 1, end: end + next.length + 1 };
}

/** Enter keeps the line's indent, one more after an opener; between a pair
 *  (`{|}`) the closer goes to its own line. */
export function newline(value: string, start: number, end: number): Change {
  const from = value.lastIndexOf('\n', start - 1) + 1;
  const lead = value.slice(from, start).match(/^[ \t]*/)![0];
  const before = value.slice(from, start).trimEnd().slice(-1);
  const after = value.slice(end, end + 1);
  const opens = '{[(>'.includes(before) && before !== '' && !(before === '>' && /\/>$|<\/[\w.]*>$/.test(value.slice(from, start).trimEnd()));
  const inner = opens ? lead + INDENT : lead;
  const pair = opens && '}])<'.includes(after) && after !== '';
  const text = `\n${inner}${pair ? `\n${lead}` : ''}`;
  const at = start + 1 + inner.length;
  return { from: start, to: end, text, start: at, end: at };
}

/** 1-based line and column of an offset. */
export function position(value: string, at: number): { line: number; col: number } {
  const before = value.slice(0, at);
  const line = before.split('\n').length;
  return { line, col: at - before.lastIndexOf('\n') };
}

/** Offset where a 1-based line starts. */
export function lineStart(value: string, line: number): number {
  let at = 0;
  for (let i = 1; i < line; i++) {
    const nl = value.indexOf('\n', at);
    if (nl === -1) return value.length;
    at = nl + 1;
  }
  return at;
}
