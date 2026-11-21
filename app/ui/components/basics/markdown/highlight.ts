// Syntax colors for a code block, without a library: one regex per language
// (comments, strings, numbers, keywords, calls, tags) cuts the text into
// pieces and the view draws each as a span — no HTML is ever built from the
// code. Unknown languages and very long blocks stay plain.

export type Kind = '' | 'cm' | 'str' | 'num' | 'kw' | 'fn' | 'tag' | 'attr' | 'key';
export interface Piece { kind: Kind; text: string }

type Rule = [Kind, string];

const words = (list: string) => String.raw`\b(?:${list.trim().split(/\s+/).join('|')})\b`;
const SLASH = String.raw`\/\*[\s\S]*?\*\/|\/\/[^\n]*`;
const HASH = String.raw`#[^\n]*`;
const QUOTES = String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`;
const BACKTICK = '`(?:\\\\.|[^`\\\\])*`';
const NUM = String.raw`\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b`;
const CALL = String.raw`\b[A-Za-z_$][\w$]*(?=\s*\()`;

const JS = words('const let var function return if else for while do switch case break continue new class extends import from export default async await try catch finally throw typeof instanceof in of this super null undefined true false void yield static get set interface type enum implements readonly as');
const PY = words('def class return if elif else for while in not and or is None True False import from as with try except finally raise lambda yield pass break continue global nonlocal async await self');
const RUST = words('fn let mut pub struct enum impl trait use mod crate self Self super match if else for while loop return break continue as ref move async await where type const static true false Some None Ok Err dyn unsafe');
const SH = words('if then else elif fi for while until do done case esac in function return export local readonly echo cd exit sudo source');
const GENERIC = words('if else for while do switch case break continue return new class public private protected static void int long float double char bool boolean string struct const import package func var type interface true false null nil try catch finally throw extends implements this');
const SQL = words('select from where insert into update delete create table drop alter join left right inner outer on group by order limit offset as and or not null values set primary key foreign references index distinct having union count');

const cLike = (keywords: string): Rule[] => [['cm', SLASH], ['str', `${QUOTES}|${BACKTICK}`], ['num', NUM], ['kw', keywords], ['fn', CALL]];

const RULES: Record<string, Rule[]> = {
  js: cLike(JS),
  rust: cLike(RUST),
  generic: cLike(GENERIC),
  py: [['cm', HASH], ['str', String.raw`"""[\s\S]*?"""|'''[\s\S]*?'''|` + QUOTES], ['num', NUM], ['kw', PY], ['fn', CALL]],
  sh: [['cm', HASH], ['str', QUOTES], ['num', NUM], ['kw', SH], ['attr', String.raw`\$\{?\w+\}?`]],
  html: [['cm', String.raw`<!--[\s\S]*?-->`], ['tag', String.raw`<\/?[A-Za-z][\w:-]*|\/?>`], ['attr', String.raw`[\w:-]+(?==)`], ['str', QUOTES]],
  css: [['cm', String.raw`\/\*[\s\S]*?\*\/`], ['str', QUOTES], ['key', String.raw`[\w-]+(?=\s*:[^:])`], ['num', String.raw`#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|rem|em|%|vh|vw|ms|s|deg|fr)?`], ['tag', String.raw`[.#][A-Za-z_][\w-]*`]],
  json: [['key', String.raw`"(?:\\.|[^"\\\n])*"(?=\s*:)`], ['str', QUOTES], ['num', '-?' + NUM], ['kw', words('true false null')]],
  sql: [['cm', String.raw`--[^\n]*|\/\*[\s\S]*?\*\/`], ['str', QUOTES], ['num', NUM], ['kw', SQL], ['fn', CALL]],
  yaml: [['cm', HASH], ['key', String.raw`^[ \t-]*[\w.-]+(?=\s*[:=])`], ['str', QUOTES], ['num', NUM], ['kw', words('true false null yes no on off')]],
};

const ALIAS: Record<string, string> = {
  js: 'js', jsx: 'js', mjs: 'js', cjs: 'js', javascript: 'js', ts: 'js', tsx: 'js', typescript: 'js',
  py: 'py', python: 'py', rs: 'rust', rust: 'rust',
  sh: 'sh', bash: 'sh', shell: 'sh', zsh: 'sh', console: 'sh',
  html: 'html', xml: 'html', svg: 'html', vue: 'html',
  css: 'css', scss: 'css', less: 'css', json: 'json', jsonc: 'json', sql: 'sql',
  yaml: 'yaml', yml: 'yaml', toml: 'yaml', ini: 'yaml',
  go: 'generic', java: 'generic', c: 'generic', h: 'generic', cpp: 'generic', 'c++': 'generic', cs: 'generic', csharp: 'generic',
  kotlin: 'generic', kt: 'generic', swift: 'generic', php: 'generic', dart: 'generic', scala: 'generic',
};

const LIMIT = 20000;
const compiled = new Map<string, RegExp>();

/** The text cut into colored pieces; joined back they are the text, untouched. */
export function highlight(text: string, lang: string): Piece[] {
  const name = ALIAS[(lang || '').trim().toLowerCase()];
  const rules = name ? RULES[name] : undefined;
  if (!name || !rules || text.length > LIMIT) return [{ kind: '', text }];
  let re = compiled.get(name);
  if (!re) {
    re = new RegExp(rules.map(([, source]) => `(${source})`).join('|'), name === 'sql' ? 'gmi' : 'gm');
    compiled.set(name, re);
  }
  const pieces: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (!m[0]) continue;
    if (i > at) pieces.push({ kind: '', text: text.slice(at, i) });
    pieces.push({ kind: rules[m.slice(1).findIndex(g => g !== undefined)][0], text: m[0] });
    at = i + m[0].length;
  }
  if (at < text.length) pieces.push({ kind: '', text: text.slice(at) });
  return pieces;
}
