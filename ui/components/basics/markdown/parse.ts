// Markdown → a small tree (no HTML strings, nothing reaches innerHTML): what
// Pi and web AIs write. Blocks: headings, paragraphs, fenced code, quotes,
// lists (nested, ordered, tasks), tables, rules. Inline: code, bold, italic,
// strikethrough, links, bare URLs. Raw HTML stays text.

export type Inline =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'strong' | 'em' | 'del'; children: Inline[] }
  | { t: 'link'; href: string; children: Inline[] };

export type Block =
  | { t: 'heading'; level: number; children: Inline[] }
  | { t: 'paragraph'; children: Inline[] }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; children: Block[] }
  | { t: 'list'; ordered: boolean; start: number; items: { task: boolean | null; children: Block[] }[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'rule' };

const FENCE = /^\s{0,3}(```+|~~~+)\s*([\w+#.-]*)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

const cells = (line: string) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => inline(c.trim()));
const startsBlock = (line: string, next = '') =>
  FENCE.test(line) || HEADING.test(line) || RULE.test(line) || ITEM.test(line) || /^\s*>/.test(line) || (line.includes('|') && TABLE_SEP.test(next));

export function parse(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(FENCE);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      blocks.push({ t: 'code', lang: fence[2].toLowerCase(), text: body.join('\n') });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) { blocks.push({ t: 'heading', level: heading[1].length, children: inline(heading[2]) }); i++; continue; }
    if (RULE.test(line)) { blocks.push({ t: 'rule' }); i++; continue; }
    if (/^\s*>/.test(line)) {
      const body: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push({ t: 'quote', children: parse(body.join('\n')) });
      continue;
    }
    if (line.includes('|') && TABLE_SEP.test(lines[i + 1] ?? '')) {
      const head = cells(line);
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      blocks.push({ t: 'table', head, rows });
      continue;
    }
    const item = line.match(ITEM);
    if (item) {
      const indent = item[1].length;
      const ordered = /\d/.test(item[2]);
      const list: Block & { t: 'list' } = { t: 'list', ordered, start: ordered ? parseInt(item[2], 10) : 1, items: [] };
      while (i < lines.length) {
        const m = lines[i].match(ITEM);
        if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
        const body = [m[3]];
        i++;
        // The item goes on while lines are indented past its marker (or blank before one).
        while (i < lines.length) {
          const l = lines[i];
          const deeper = l.match(/^(\s*)/)![1].length > indent;
          if (l.trim() && deeper) { body.push(l.slice(Math.min(indent + 2, l.match(/^(\s*)/)![1].length))); i++; }
          else if (!l.trim() && (lines[i + 1] ?? '').match(/^(\s*)/)![1].length > indent && lines[i + 1].trim()) { body.push(''); i++; }
          else break;
        }
        const task = body[0].match(/^\[([ xX])\]\s+/);
        if (task) body[0] = body[0].slice(task[0].length);
        list.items.push({ task: task ? task[1] !== ' ' : null, children: parse(body.join('\n')) });
      }
      blocks.push(list);
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i].trim() && !(para.length && startsBlock(lines[i], lines[i + 1]))) para.push(lines[i++].trim());
    blocks.push({ t: 'paragraph', children: inline(para.join('\n')) });
  }
  return blocks;
}

const INLINE = /(`+)([\s\S]+?)\1|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])|!?\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;

export function inline(text: string): Inline[] {
  const out: Inline[] = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index! > last) out.push({ t: 'text', text: text.slice(last, m.index) });
    last = m.index! + m[0].length;
    if (m[1]) out.push({ t: 'code', text: m[2].replace(/^ (.*) $/s, '$1') });
    else if (m[3] ?? m[4]) out.push({ t: 'strong', children: inline(m[3] ?? m[4]) });
    else if (m[5]) out.push({ t: 'del', children: inline(m[5]) });
    else if (m[6] ?? m[7]) out.push({ t: 'em', children: inline(m[6] ?? m[7]) });
    else if (m[9]) out.push({ t: 'link', href: m[9], children: m[8] ? inline(m[8]) : [{ t: 'text', text: m[9] }] });
    else if (m[10]) out.push({ t: 'link', href: m[10], children: [{ t: 'text', text: m[10] }] });
  }
  if (last < text.length) out.push({ t: 'text', text: text.slice(last) });
  return out;
}
