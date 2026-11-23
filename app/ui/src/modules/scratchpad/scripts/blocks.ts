// What each block type is (Aurora's catalog): its group in the Insert
// panel, its tone (the rail of its card), its icon, and how it reads as
// markdown. Pure: tested in blocks.test.ts.

import { gridOf, toDotMarkdown } from '../../../../components/demo_uistudio/toolkits/dotgrid.ts';
import { pictureOf, rdp, toSvg, type El } from '../../../../components/demo_uistudio/toolkits/model.ts';
export interface Block { id: string; note_id: string; type: string; text: string; data: Record<string, any>; updated_at: number }

export type Tone = 'text' | 'list' | 'view' | 'media';
export type Group = 'basic' | 'rich' | 'views';

export const TYPES: { type: string; group: Group; tone: Tone; icon: string }[] = [
  { type: 'paragraph', group: 'basic', tone: 'text', icon: 'type' },
  { type: 'heading_1', group: 'basic', tone: 'text', icon: 'type' },
  { type: 'heading_2', group: 'basic', tone: 'text', icon: 'type' },
  { type: 'heading_3', group: 'basic', tone: 'text', icon: 'type' },
  { type: 'bullet', group: 'basic', tone: 'list', icon: 'menu' },
  { type: 'todo', group: 'basic', tone: 'list', icon: 'check' },
  { type: 'quote', group: 'basic', tone: 'text', icon: 'bookmark' },
  { type: 'callout', group: 'rich', tone: 'text', icon: 'info' },
  { type: 'toggle', group: 'rich', tone: 'view', icon: 'chevronRight' },
  { type: 'image', group: 'rich', tone: 'media', icon: 'image' },
  { type: 'bookmark', group: 'rich', tone: 'media', icon: 'link' },
  { type: 'code', group: 'rich', tone: 'media', icon: 'code' },
  { type: 'divider', group: 'rich', tone: 'view', icon: 'minus' },
  { type: 'mini_table', group: 'views', tone: 'view', icon: 'grid' },
  { type: 'mini_kanban', group: 'views', tone: 'view', icon: 'layers' },
  { type: 'form_field', group: 'views', tone: 'view', icon: 'clipboard' },
  { type: 'drawing', group: 'views', tone: 'view', icon: 'edit' },
];
export const typeOf = (type: string) => TYPES.find(t => t.type === type) ?? TYPES[0];
/** Blocks whose content is rows of text in the prose editor. */
export const ROWS = ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bullet', 'todo', 'quote', 'callout'];
/** Enter on an empty one of these turns it into text (a list ends). */
export const ENDS_ON_EMPTY = ['bullet', 'todo', 'quote'];

/** The Slash menu: types whose name or id contain the query. */
export function filterTypes(query: string, name: (type: string) => string): string[] {
  const q = query.trim().toLowerCase();
  return TYPES.map(t => t.type).filter(type => !q || type.includes(q) || name(type).toLowerCase().includes(q));
}

/** Which rows of a task block are done: one entry per row; a block from
 *  before rows has one boolean for its one row. */
export function rowsChecked(data: Record<string, any>, rows: number): boolean[] {
  const c = data?.checked;
  return Array.from({ length: rows }, (_, i) => (Array.isArray(c) ? c[i] === true : c === true && i === 0));
}

export const rowCount = (text: string) => text.split('\n').length;

/** The first line with something on it (a folded block's peek). */
export const peekOf = (b: Block) => (b.data?.label || b.text.split('\n').find(l => l.trim()) || '').slice(0, 140);

/** Portable vector Markdown for sketches. Simplification affects only the copy,
 * not persisted points. The tolerance is measured in drawing coordinates. */
export function sketchMarkdown(data: Record<string, any>): string {
  const pages: El[][] = Array.isArray(data?.pages)
    ? data.pages.map((page: any) => Array.isArray(page?.els) ? page.els as El[] : [])
    : Array.isArray(data?.strokes) ? [data.strokes.map((stroke: number[], i: number) => ({
        kind: 'stroke' as const, id: `legacy-${i}`, brush: 'pencil' as const,
        color: 'currentColor', width: 3, opacity: 1, dash: false, glow: false,
        rotate: 0, flip: false,
        points: Array.from({ length: Math.floor(stroke.length / 2) }, (_, j) => ({ x: stroke[j * 2], y: stroke[j * 2 + 1] })),
      }))] : [];
  return pages.flatMap((page, i) => {
    if (!page.length) return [];
    const drawing = pictureOf(page);
    const lean = drawing.els.map(el => el.kind === 'stroke'
      ? { ...el, points: rdp(el.points, Math.max(1, el.width * 0.35)) } : el);
    const svg = toSvg(lean, '#ffffff', '#000000', drawing.area);
    return [`Vesper Sketch — page ${i + 1} (SVG; simplified copy)\n\`\`\`svg\n${svg}\n\`\`\``];
  }).join('\n\n');
}

/** Optional headings belong to existing block titles; no migrations needed. */
export type HeadingLevel = 1 | 2 | 3;
export function blockTitleLevel(b: Block): HeadingLevel {
  const n = Number(b.data?.title_level);
  return n === 1 || n === 2 || n === 3 ? n : 2;
}
export interface BlockHeading { text: string; level: HeadingLevel }
export function blockHeadings(b: Block): BlockHeading[] {
  const label = typeof b.data?.label === 'string' ? b.data.label.trim().replace(/\s+/g, ' ') : '';
  const level = /^heading_[123]$/.test(b.type) ? Number(b.type.slice(-1)) as HeadingLevel : null;
  const body = level ? b.text.trim().replace(/\s+/g, ' ') : '';
  return [
    ...(label ? [{ text: label, level: blockTitleLevel(b) }] : []),
    ...(body && body !== label ? [{ text: body, level: level! }] : []),
  ];
}
function blockBodyMarkdown(b: Block): string {
  const rows = b.text.split('\n');
  switch (b.type) {
    case 'heading_1': return b.text.trim() ? `# ${b.text}` : '';
    case 'heading_2': return b.text.trim() ? `## ${b.text}` : '';
    case 'heading_3': return b.text.trim() ? `### ${b.text}` : '';
    case 'bullet': return rows.map(r => `- ${r}`).join('\n');
    case 'todo': {
      const done = rowsChecked(b.data, rows.length);
      return rows.map((r, i) => {
        // A row that already carries its own task bracket (`[x]`/`[ ]`) uses it:
        // no double checkbox in reading/export.
        const own = r.match(/^\[([ xX])\]\s*/);
        if (own) return `- [${own[1] === ' ' ? ' ' : 'x'}] ${r.slice(own[0].length)}`;
        return `- [${done[i] ? 'x' : ' '}] ${r}`;
      }).join('\n');
    }
    case 'quote': return rows.map(r => `> ${r}`).join('\n');
    case 'callout': return `> [!${String(b.data?.tone ?? 'info').toUpperCase()}]\n${rows.map(r => `> ${r}`).join('\n')}`;
    case 'code': return `\`\`\`${b.data?.lang ?? ''}\n${b.text}\n\`\`\``;
    case 'divider': return '---';
    case 'toggle': return `<details>\n<summary>${b.text}</summary>\n\n${b.data?.body ?? ''}\n</details>`;
    case 'mini_table': {
      const cols: string[] = b.data?.columns ?? [];
      const body: string[][] = b.data?.rows ?? [];
      return [`| ${cols.join(' | ')} |`, `|${' --- |'.repeat(cols.length)}`, ...body.map(r => `| ${r.join(' | ')} |`)].join('\n');
    }
    case 'mini_kanban': return (b.data?.columns ?? []).map((c: any) => `- **${c.title}**: ${(c.cards ?? []).join(' · ')}`).join('\n');
    case 'form_field': return `**${b.text || 'Field'}:** ${b.data?.value ?? ''}`;
    case 'bookmark': return `[${b.text || b.data?.url || ''}](${b.data?.url ?? ''})${b.data?.description ? `\n${b.data.description}` : ''}`;
    case 'image': return `![${b.text}](${b.data?.file_id ? `/api/scratchpad/files/${b.data.file_id}` : ''})`;
    case 'drawing': return b.data?.mode === 'grid' ? (toDotMarkdown(gridOf(b.data)) ?? '') : sketchMarkdown(b.data ?? {});
    default: return b.text;
  }
}

/** Same optional headings in Reading, copy/export, Pi and outline. */
export function blockMarkdown(b: Block): string {
  const body = blockBodyMarkdown(b);
  const label = typeof b.data?.label === 'string' ? b.data.label.trim().replace(/\s+/g, ' ') : '';
  if (!label) return body;
  const heading = `${'#'.repeat(blockTitleLevel(b))} ${label}`;
  // A heading block can also have a title. Avoid duplicate matching headings.
  if (/^heading_[123]$/.test(b.type) && b.text.trim().replace(/\s+/g, ' ') === label) return heading;
  return [heading, body].filter(Boolean).join('\n\n');
}

export const noteMarkdown = (title: string, blocks: Block[]) =>
  [title.trim() && `# ${title.trim()}`, ...blocks.map(blockMarkdown).filter(Boolean)].filter(Boolean).join('\n\n');

/** Aurora's footer: blocks, words, ~tokens, minutes to read, sections, tasks. */
export function stats(blocks: Block[]) {
  const text = blocks.map(b => [b.data?.label, b.text].filter(Boolean).join(' ')).join(' ');
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  const todo = blocks.filter(b => b.type === 'todo');
  const tasks = todo.reduce((n, b) => n + rowCount(b.text), 0);
  const done = todo.reduce((n, b) => n + rowsChecked(b.data, rowCount(b.text)).filter(Boolean).length, 0);
  return {
    blocks: blocks.filter(b => b.type !== 'divider').length, words, tokens: Math.ceil(text.length / 4),
    minutes: Math.max(1, Math.round(words / 220)), sections: blocks.reduce((n, b) => n + blockHeadings(b).length, 0), tasks, done,
  };
}

/** Pasted text cleaned (Aurora's Normalize): CRLF, NBSP, trailing spaces,
 *  runs of blank lines; never the headings or the content itself. */
export function normalize(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/ /g, ' ').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
}

/** A task list's row arrays (checked, notes) after rows were added or
 *  removed at `at`: the entries follow their rows. */
export function spliceRows<T>(list: T[] | undefined, at: number, removed: number, added: number, fill: T): T[] {
  const next = [...(list ?? [])];
  next.splice(at, removed, ...Array.from({ length: added }, () => fill));
  return next;
}

/** Where the rows changed between two texts: the first differing row, how
 *  many old rows went and how many new ones came (for spliceRows). */
export function rowChange(before: string, after: string): { at: number; removed: number; added: number } {
  const a = before.split('\n'), b = after.split('\n');
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let e = 0;
  while (e < a.length - s && e < b.length - s && a[a.length - 1 - e] === b[b.length - 1 - e]) e++;
  return { at: s, removed: a.length - s - e, added: b.length - s - e };
}

export { blankGrid, gridErase, gridOf, gridWrite } from '../../../../components/demo_uistudio/toolkits/dotgrid.ts';
