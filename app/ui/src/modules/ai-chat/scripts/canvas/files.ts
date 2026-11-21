// The Canvas's files: what kind each one is, the page an HTML file makes
// with its CSS and JS siblings (each element marked with its source line,
// plus a bridge that reports the console and what the person picks), and
// the lines a selection or an element covers. Pure helpers; the panel is
// view/canvas/CanvasView.tsx.
import { type Lang } from '../../../../../components/basics/code-editor/highlight.ts';

export interface CanvasFile {
  path: string;
  /** The text; for an image, its URL (a data: URL in fixtures). */
  text: string;
  /** Pi wrote it in the last turn (a dot on its tab). */
  changed?: boolean;
}

export type Kind = 'html' | 'css' | 'js' | 'md' | 'slides' | 'csv' | 'mmd' | 'svg' | 'json' | 'image' | 'code';
export type Mode = 'edit' | 'suggest' | 'variants';
export type Lines = { from: number; to: number };

const KINDS: Record<string, Kind> = {
  html: 'html', htm: 'html', css: 'css', js: 'js', mjs: 'js', md: 'md', csv: 'csv', mmd: 'mmd', mermaid: 'mmd',
  svg: 'svg', json: 'json', png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image',
};
const LANGS: Record<string, Lang> = { html: 'html', htm: 'html', css: 'css', js: 'js', mjs: 'js', ts: 'ts', tsx: 'tsx', md: 'md', svg: 'svg', json: 'json' };

export const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);
/** A file's extension, lower case: also the language a canvas script runs with (py, sh, js…). */
export const extOf = (path: string) => nameOf(path).split('.').pop()!.toLowerCase();
export const kindOf = (path: string): Kind => (nameOf(path).toLowerCase().endsWith('.slides.md') ? 'slides' : KINDS[extOf(path)] ?? 'code');
export const langOfFile = (path: string): Lang => LANGS[extOf(path)] ?? 'text';
/** Kinds the preview draws by themselves (HTML draws with its siblings). */
export const drawn = (kind: Kind) => ['md', 'slides', 'csv', 'mmd', 'svg', 'image'].includes(kind);

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Each opening tag of the HTML gets `data-vl="<its line>"` (not inside
 *  <script>, <style> or comments), so a picked element knows its code. */
export function withLines(html: string): string {
  let raw: string | null = null;
  return html.split('\n').map((line, i) => {
    let out = '';
    let at = 0;
    while (at < line.length) {
      if (raw) {
        const end = line.toLowerCase().indexOf(raw, at);
        if (end < 0) { out += line.slice(at); break; }
        out += line.slice(at, end + raw.length);
        at = end + raw.length;
        raw = null;
        continue;
      }
      const tag = /<(!--|[a-zA-Z][\w-]*)/.exec(line.slice(at));
      if (!tag) { out += line.slice(at); break; }
      const start = at + tag.index;
      const name = tag[1].toLowerCase();
      if (name === '!--') { out += line.slice(at, start + 4); at = start + 4; raw = '-->'; continue; }
      out += line.slice(at, start + 1 + tag[1].length) + ` data-vl="${i + 1}"`;
      at = start + 1 + tag[1].length;
      if (name === 'script' || name === 'style') raw = `</${name}`;
    }
    return out;
  }).join('\n');
}

/** The lines an element spans: from its opening tag on `line` to the line
 *  of its matching closing tag (the same line for a void or self-closing one). */
export function elementLines(html: string, line: number, tag: string): Lines {
  const rest = html.split('\n').slice(line - 1).join('\n');
  const open = new RegExp(`<${escape(tag)}(?=[\\s>/])`, 'gi');
  const first = open.exec(rest);
  if (!first) return { from: line, to: line };
  const head = rest.slice(first.index, rest.indexOf('>', first.index) + 1);
  if (head.endsWith('/>') || ['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'area', 'col', 'wbr'].includes(tag)) return { from: line, to: line };
  const any = new RegExp(`<(/?)${escape(tag)}(?=[\\s>/])`, 'gi');
  any.lastIndex = first.index;
  let depth = 0;
  for (let m = any.exec(rest); m; m = any.exec(rest)) {
    depth += m[1] ? -1 : 1;
    if (!depth) return { from: line, to: line + rest.slice(0, m.index).split('\n').length - 1 };
  }
  return { from: line, to: line };
}

/** Runs first in the preview: sends the page's console and errors to the
 *  panel; while picking, outlines what is under the pointer and sends the
 *  element clicked; asked for a snapshot, draws itself into a picture (an
 *  SVG foreignObject of its own document: no network, nothing to install).
 *  Only the panel listens (it checks the sender). */
export const BRIDGE = `(() => {
  const post = m => parent.postMessage({ vesperCanvas: m }, '*');
  const text = a => a.map(x => { try { return typeof x === 'string' ? x : JSON.stringify(x); } catch { return String(x); } }).join(' ');
  for (const level of ['log', 'info', 'warn', 'error']) {
    const original = console[level];
    console[level] = (...a) => { post({ type: 'console', level, text: text(a) }); original.apply(console, a); };
  }
  addEventListener('error', e => post({ type: 'console', level: 'error', text: e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '') }));
  let picking = false, color = '#8b5cf6', box = null;
  const target = e => e.target && e.target.closest && e.target.closest('[data-vl]');
  addEventListener('message', e => {
    const m = e.data && e.data.vesperCanvas;
    if (m && m.type === 'pick') { picking = m.on; color = m.color || color; if (!picking && box) { box.remove(); box = null; } }
    if (m && m.type === 'snapshot') snap().then(image => post({ type: 'snapshot', image, width: innerWidth }), err => post({ type: 'snapshot', error: String((err && err.message) || err), width: innerWidth }));
  });
  async function snap() {
    const root = document.documentElement;
    const w = root.clientWidth, h = Math.min(Math.max(root.scrollHeight, innerHeight), 4000);
    if (!w || !h) throw new Error('the preview has no size');
    const clone = root.cloneNode(true);
    clone.querySelectorAll('script, [data-vesper-pick]').forEach(el => el.remove());
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '"><foreignObject width="100%" height="100%">' + new XMLSerializer().serializeToString(clone) + '</foreignObject></svg>';
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const scale = Math.min(1, 1280 / w);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.scale(scale, scale);
    g.drawImage(img, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.82);
  }
  addEventListener('mousemove', e => {
    if (!picking) return;
    const el = target(e);
    if (!el) return;
    if (!box) { box = document.createElement('div'); box.setAttribute('data-vesper-pick', ''); }
    const r = el.getBoundingClientRect();
    box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border-radius:4px;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height + 'px;outline:2px solid ' + color + ';background:' + color + '22';
    document.documentElement.appendChild(box);
  }, true);
  addEventListener('click', e => {
    if (!picking) return;
    e.preventDefault();
    e.stopPropagation();
    const el = target(e);
    if (el) post({ type: 'pick', line: Number(el.dataset.vl), tag: el.tagName.toLowerCase(), text: (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60) });
  }, true);
})();`;

/** The page the files make together: the HTML file (its elements marked
 *  with their lines) with every CSS and JS file inlined — linked or not,
 *  since a sandboxed frame reaches no file — and the bridge first. Null
 *  without an HTML file. */
export function compose(files: CanvasFile[]): string | null {
  const html = files.find(f => kindOf(f.path) === 'html');
  if (!html) return null;
  let doc = withLines(html.text);
  const styles: string[] = [];
  const scripts: string[] = [];
  for (const f of files) {
    const name = escape(nameOf(f.path));
    if (kindOf(f.path) === 'css') {
      doc = doc.replace(new RegExp(`<link[^>]*href=["']?(?:\\./)?${name}["']?[^>]*>`, 'gi'), '');
      styles.push(`<style data-file="${nameOf(f.path)}">\n${f.text}\n</style>`);
    } else if (kindOf(f.path) === 'js') {
      doc = doc.replace(new RegExp(`<script[^>]*src=["']?(?:\\./)?${name}["']?[^>]*>\\s*</script>`, 'gi'), '');
      scripts.push(`<script data-file="${nameOf(f.path)}">\n${f.text}\n</script>`);
    }
  }
  // Functions as replacements: a `$&` inside the code must stay as written.
  const bridge = `<script>${BRIDGE}</script>`;
  const css = styles.join('\n');
  const js = scripts.join('\n');
  const head = /<head(?=[\s>])[^>]*>/i.exec(doc);
  doc = head ? doc.slice(0, head.index + head[0].length) + bridge + doc.slice(head.index + head[0].length) : bridge + doc;
  doc = /<\/head>/i.test(doc) ? doc.replace(/<\/head>/i, () => `${css}\n</head>`) : doc.replace(bridge, () => bridge + css);
  const body = doc.search(/<\/body>(?![\s\S]*<\/body>)/i);
  return body < 0 ? doc + js : doc.slice(0, body) + js + '\n' + doc.slice(body);
}

/** The lines (1-based, both ends in) a selection covers; one that ends
 *  right after a newline does not take the next line. */
export function linesOf(text: string, start: number, end: number): Lines {
  const line = (at: number) => text.slice(0, at).split('\n').length;
  const from = line(start);
  const to = end > start && text[end - 1] === '\n' ? line(end - 1) : line(end);
  return { from, to: Math.max(from, to) };
}

export const linesLabel = ({ from, to }: Lines) => (from === to ? `${from}` : `${from}–${to}`);

/** Quick actions per kind: an i18n key `canvas.quick.<id>` is the label,
 *  `canvas.quick.<id>_ask` what it asks. */
export const QUICK: Record<Kind, string[]> = {
  html: ['responsive', 'dark', 'a11y'],
  css: ['responsive', 'dark', 'tidy'],
  js: ['explain', 'fix', 'comments'],
  md: ['shorter', 'tone', 'translate'],
  slides: ['shorter', 'tone', 'more_slides'],
  csv: ['explain', 'tidy'],
  mmd: ['explain', 'simplify'],
  svg: ['simplify', 'dark'],
  json: ['explain', 'tidy'],
  image: ['variations'],
  code: ['explain', 'fix', 'comments'],
};
