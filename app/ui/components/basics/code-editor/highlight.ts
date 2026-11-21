export type Lang = 'tsx' | 'ts' | 'js' | 'css' | 'json' | 'md' | 'html' | 'svg' | 'text';
const JS_KEYWORDS = 'as|async|await|break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|finally|for|from|function|if|implements|import|in|instanceof|interface|let|new|of|private|protected|public|readonly|return|static|super|switch|this|throw|try|type|typeof|var|void|while|with|yield|keyof|declare|namespace|satisfies';
type Rule = [cls: string, source: string];
const JS: Rule[] = [
 ['comment', String.raw`\/\*[\s\S]*?(?:\*\/|(?![\s\S]))|\/\/[^\n]*`],
 ['string', String.raw`\`(?:\\[\s\S]|[^\`\\])*\`?|'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?`],
 ['tag', String.raw`<\/?[A-Za-z][\w.:-]*|\/>`],
 ['attr', String.raw`\b[a-zA-Z_][\w-]*(?==[{"'])`],
 ['keyword', String.raw`\b(?:${JS_KEYWORDS})\b`],
 ['literal', String.raw`\b(?:true|false|null|undefined|NaN|Infinity)\b`],
 ['number', String.raw`\b(?:0[xX][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?n?)\b`],
 ['type', String.raw`\b[A-Z][\w$]*\b`],
 ['fn', String.raw`\b[a-zA-Z_$][\w$]*(?=\s*\()`],
];
const CSS: Rule[] = [
 ['comment', String.raw`\/\*[\s\S]*?(?:\*\/|(?![\s\S]))`],
 ['string', String.raw`'(?:\\.|[^'\\\n])*'?|"(?:\\.|[^"\\\n])*"?`],
 ['keyword', String.raw`@[\w-]+|!important`],
 ['attr', String.raw`^[ \t]*(?:--)?[a-zA-Z_][\w-]*(?=\s*:(?![^\n{]*\{))|(?<=[{;][ \t]*)(?:--)?[a-zA-Z_][\w-]*(?=\s*:)`],
 ['number', String.raw`#[\da-fA-F]{3,8}\b|-?\b\d+(?:\.\d+)?(?:%|[a-z]+)?\b`],
 ['fn', String.raw`\b[\w-]+(?=\()`],
 ['type', String.raw`[.#][\w-]+|::?[\w-]+`],
];
const JSON_RULES: Rule[] = [
 ['attr', String.raw`"(?:\\.|[^"\\\n])*"(?=\s*:)`],
 ['string', String.raw`"(?:\\.|[^"\\\n])*"?`],
 ['literal', String.raw`\b(?:true|false|null)\b`],
 ['number', String.raw`-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b`],
];
const MD: Rule[] = [
 ['comment', String.raw`^\`\`\`[^\n]*|^~~~[^\n]*`],
 ['keyword', String.raw`^#{1,6} [^\n]*`],
 ['string', String.raw`\`[^\`\n]+\``],
 ['type', String.raw`\*\*[^*\n]+\*\*|__[^_\n]+__`],
 ['fn', String.raw`\[[^\]\n]*\]\([^)\n]*\)`],
 ['tag', String.raw`^[ \t]*(?:[-*+]|\d+\.)(?= )|^>`],
];
const HTML: Rule[] = [
 ['comment', String.raw`<!--[\s\S]*?(?:-->|(?![\s\S]))`],
 ['string', String.raw`"[^"\n]*"?|'[^'\n]*'?`],
 ['tag', String.raw`<\/?[A-Za-z][\w:-]*|\/?>`],
 ['attr', String.raw`\b[\w:-]+(?==)`],
];
const compile = (rules: Rule[]) => ({ classes: rules.map(r => r[0]), re: new RegExp(rules.map(r => `(${r[1]})`).join('|'), 'gm') });
const LANGS: Partial<Record<Lang, ReturnType<typeof compile>>> = {
 tsx: compile(JS), ts: compile(JS), js: compile(JS), css: compile(CSS), json: compile(JSON_RULES), md: compile(MD), html: compile(HTML), svg: compile(HTML),
};
export function langOf(file: string): Lang {
 const ext = file.split('.').pop()?.toLowerCase()?? '';
 return (['tsx', 'ts', 'js', 'css', 'json', 'md', 'html', 'svg'].includes(ext)? ext : ext === 'jsx' || ext === 'mjs'? 'js' : 'text') as Lang;
}
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// --- inline image chip for prose: MEDIUM ATOMIC CHIP (14ch) + GENIAL ---
export const MEDIUM_CHIP_WIDTH = 14;
export const CHIP_CHAR = "\u2007";

function short(n: number) { return n >= 1000? `${(n/1000).toFixed(1)}k` : `${n}`; }
function tokenLabelFor(src: string, alt: string) {
 if (src.startsWith('data:')) {
  const approx = Math.round((src.length * 0.75) / 24);
  return `≈${short(Math.max(12, approx))}`;
 }
 const n = Math.max(24, (alt.length * 17 + src.length % 100));
 return `≈${short(n)}`;
}

let globalIdx = 0;
export function resetChipIdx(){ globalIdx = 0; }

function chipHtml(alt: string, src: string) {
 const a = escAttr(alt || 'foto');
 const s = escAttr(src);
 const safe = s.replace(/'/g, "%27");
 const labelRaw = (alt || 'foto').trim() || 'foto';
 const label = esc(labelRaw.slice(0, 6));
 const token = tokenLabelFor(src, alt);
 const idx = globalIdx++;
 return `<span class="vesper-image is-inline is-chip vesper-prose-img-chip is-medium is-expandable is-select" data-idx="${idx}" data-src="${s}" data-alt="${a}" title="${a} — clic para expandir, doble clic para ampliar" style="width:${MEDIUM_CHIP_WIDTH}ch" contenteditable="false">` +
 `<img class="vesper-image-src is-thumb" src="${safe}" alt="${a}" loading="lazy" onerror="this.style.display='none'" />` +
 `<span class="vesper-image-label">${label}</span>` +
 `<span class="vesper-image-badge is-token">${token}</span>` +
 `<span class="vesper-image-hover-preview"><img src="${safe}" alt="${a}" loading="lazy" /></span>` +
 `</span>`;
}

function isOnlyImageLine(raw: string): { alt: string; src: string } | null {
 const trimmed = raw.trim();
 const m = /^!\[([^\]]*)\]\(([^)]+)\)$/.exec(trimmed);
 if (!m) return null;
 if (m[2].startsWith('file://') || m[2].startsWith('data:image/') || m[2].startsWith('/api/scratchpad/files/')) return { alt: m[1], src: m[2] };
 return null;
}

function blockHtml(alt: string, src: string) {
 const a = escAttr(alt || 'foto');
 const s = escAttr(src);
 const safe = s.replace(/'/g, "%27");
 const label = esc((alt || 'foto').slice(0, 24));
 const token = tokenLabelFor(src, alt);
 const idx = globalIdx++;
 return `<span class="vesper-image is-block vesper-prose-img-chip is-block is-expandable" data-idx="${idx}" data-src="${s}" data-alt="${a}" contenteditable="false">` +
 `<img class="vesper-image-src is-full" src="${safe}" alt="${a}" loading="lazy" />` +
 `<span class="vesper-image-block-meta"><span class="vesper-image-label">${label}</span><span class="vesper-image-badge is-token">${token}</span></span>` +
 `</span>`;
}

const IMAGE_MD_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;
const BARE_IMG_RE = /(file:\/\/[^\s)]+|data:image\/[^;]+;base64,[^\s)]+|\/api\/scratchpad\/files\/[^\s)]+)/g;

function renderPlainWithBare(text: string): string {
 let out = '';
 let last = 0;
 BARE_IMG_RE.lastIndex = 0;
 let m: RegExpExecArray | null;
 while ((m = BARE_IMG_RE.exec(text))!== null) {
  const before = text.slice(last, m.index);
  if (before) out += esc(before);
  out += chipHtml('foto', m[1]);
  last = m.index + m[0].length;
 }
 out += esc(text.slice(last));
 return out;
}

function renderLineWithChips(raw: string): string {
 if (!raw) return '';
 const only = isOnlyImageLine(raw);
 if (only) return blockHtml(only.alt, only.src);
 let out = '';
 let last = 0;
 IMAGE_MD_RE.lastIndex = 0;
 let m: RegExpExecArray | null;
 while ((m = IMAGE_MD_RE.exec(raw))!== null) {
  const before = raw.slice(last, m.index);
  if (before) out += renderPlainWithBare(before);
  out += chipHtml(m[1], m[2]);
  last = m.index + m[0].length;
 }
 const after = raw.slice(last);
 if (after) out += renderPlainWithBare(after);
 return out;
}

export function tokens(text: string, lang: Lang): [string, string][] {
 const spec = LANGS[lang];
 if (!spec) return [['', text]];
 const out: [string, string][] = [];
 let last = 0;
 spec.re.lastIndex = 0;
 for (let m = spec.re.exec(text); m; m = spec.re.exec(text)) {
  if (!m[0]) { spec.re.lastIndex++; continue; }
  if (m.index > last) out.push(['', text.slice(last, m.index)]);
  const group = m.findIndex((g, i) => i > 0 && g!== undefined);
  out.push([spec.classes[group - 1], m[0]]);
  last = m.index + m[0].length;
 }
 if (last < text.length) out.push(['', text.slice(last)]);
 return out;
}

export function highlight(text: string, lang: Lang): string[] {
 if (lang === 'text') {
  resetChipIdx();
  return text.split('\n').map(renderLineWithChips);
 }
 const lines: string[] = [''];
 for (const [cls, part] of tokens(text, lang)) {
  part.split('\n').forEach((piece, i) => {
   if (i) lines.push('');
   if (piece) lines[lines.length - 1] += cls? `<span class="tk-${cls}">${esc(piece)}</span>` : esc(piece);
  });
 }
 return lines;
}
