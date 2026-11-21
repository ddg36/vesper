// Cross-file source relationships for the Hand-made JS Inspector.
// No filesystem/API dependency: callers supply read(file). Never runs scripts.
import type { JsEventInfo } from './JsInspector.tsx';
export type ReadSource = (path: string) => Promise<string>;
const lineAt = (source: string, at: number) => source.slice(0, at).split('\n').length;
const escapeRx = (s: string) => s.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
const calls = (body: string, self: string): string[] =>
  [...body.matchAll(/\b([a-zA-Z_$][\w$]*)\s*\(/g)]
    .map(m => m[1])
    .filter(name => !['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'addEventListener',
      'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', self].includes(name))
    .slice(0, 8).map(name => name + '()');


/** Return the actual declaration body, not the following lines in the file.
 * Respect braces inside comments and strings when locating the close. */
function declarationBody(source: string, at: number, variable: boolean): { body: string; end: number } {
  let open = -1;
  if (variable) {
    const arrow = source.indexOf('=>', at);
    if (arrow < 0 || arrow - at > 350) return { body: '', end: at };
    let cursor = arrow + 2;
    while (/\s/.test(source[cursor] ?? '')) cursor++;
    if (source[cursor] !== '{') {
      const untilSemicolon = source.indexOf(';', cursor);
      const untilNewline = source.indexOf('\n', cursor);
      const ends = [untilSemicolon, untilNewline, cursor + 1800].filter(n => n >= cursor);
      const end = Math.min(...ends);
      return { body: source.slice(cursor, end), end };
    }
    open = cursor;
  } else {
    const closeParams = source.indexOf(')', at);
    open = source.indexOf('{', closeParams + 1);
    if (closeParams < 0 || open < 0 || open - at > 500) return { body: '', end: at };
  }
  let depth = 0;
  let quote = '';
  let comment = '';
  let escaped = false;
  for (let i = open; i < Math.min(source.length, open + 20000); i++) {
    const c = source[i], next = source[i + 1];
    if (comment === 'line') {
      if (c === '\n') comment = '';
      continue;
    }
    if (comment === 'block') {
      if (c === '*' && next === '/') { comment = ''; i++; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && next === '/') { comment = 'line'; i++; continue; }
    if (c === '/' && next === '*') { comment = 'block'; i++; continue; }
    if (c === "'" || c === '"' || c === String.fromCharCode(96)) { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}' && --depth === 0) return { body: source.slice(open + 1, i), end: i + 1 };
  }
  return { body: '', end: at };
}

type Definition = { line: number; steps: string[]; snippet: string };
function definition(source: string, name: string, mustExport: boolean): Definition | null {
  const safe = escapeRx(name);
  const prefix = mustExport ? '(?:export\\s+(?:default\\s+)?)' : '(?:export\\s+(?:default\\s+)?)?';
  const patterns = [
    new RegExp('\\b' + prefix + '(?:async\\s+)?function\\s+' + safe + '\\s*\\('),
    new RegExp('\\b' + prefix + '(?:const|let|var)\\s+' + safe + '\\s*='),
  ];
  const hits = patterns.map(re => re.exec(source)?.index).filter((v): v is number => v !== undefined);
  if (!hits.length) return null;
  const at = Math.min(...hits);
  const line = lineAt(source, at);
  const variable = /^(?:export\s+)?(?:const|let|var)\s+/.test(source.slice(at, at + 90));
  const body = declarationBody(source, at, variable);
  return { line, steps: calls(body.body, name), snippet: source.slice(at, Math.min(body.end, at + 1800)) };
}
function relativePath(sourceFile: string, specifier: string): string {
  const dir = sourceFile.replace(/\\/g, '/').split('/').slice(0, -1);
  for (const token of specifier.split('/')) {
    if (token === '..') dir.pop();
    else if (token && token !== '.') dir.push(token);
  }
  return dir.join('/');
}
function candidates(file: string): string[] {
  const out = [file];
  if (!/\.(?:[cm]?js|tsx?|jsx)$/.test(file)) out.push(...['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'].map(ext => file + ext));
  if (file.endsWith('.js')) out.push(file.slice(0, -3) + '.ts', file.slice(0, -3) + '.tsx');
  return [...new Set(out)];
}
type ImportBinding = { exported: string; specifier: string };
function imports(source: string): Map<string, ImportBinding> {
  const found = new Map<string, ImportBinding>();
  const re = /\bimport\s+(?:type\s+)?\{([^}]+)\}\s+from\s*['"]([^'"]+)['"]/g;
  for (const m of source.matchAll(re)) {
    if (!m[2].startsWith('.')) continue;
    for (const binding of m[1].split(',')) {
      const parts = binding.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      const exported = parts[0]?.trim();
      const local = (parts[1] ?? parts[0])?.trim();
      if (exported && local && /^[\w$]+$/.test(local)) found.set(local, { exported, specifier: m[2] });
    }
  }
  for (const m of source.matchAll(/\bimport\s+([A-Za-z_$][\w$]*)\s+from\s*['"]([^'"]+)['"]/g)) {
    if (m[2].startsWith('.')) found.set(m[1], { exported: 'default', specifier: m[2] });
  }
  return found;
}
/** Resolve direct local/imported handler definitions; leave unknowns unknown.
 * Reads only direct relative imports used by event handlers. */
export async function resolveJsRelationships(
  events: JsEventInfo[], source: string, file: string, read?: ReadSource,
): Promise<JsEventInfo[]> {
  const bindings = imports(source);
  const cache = new Map<string, Promise<string | null>>();
  const safeRead = (path: string) => {
    if (!read) return Promise.resolve(null);
    if (!cache.has(path)) cache.set(path, read(path).catch(() => null));
    return cache.get(path)!;
  };
  return Promise.all(events.map(async event => {
    const name = event.handler;
    if (!/^[A-Za-z_$][\w$]*$/.test(name)) return event;
    const local = definition(source, name, false);
    if (local) return { ...event, handlerFile: file, handlerLine: local.line, handlerSnippet: local.snippet, steps: local.steps };
    const imported = bindings.get(name);
    if (!imported || !read) return event;
    for (const candidate of candidates(relativePath(file, imported.specifier))) {
      const importedSource = await safeRead(candidate);
      if (!importedSource) continue;
      const defaultMatch = imported.exported === 'default'
        ? /\bexport\s+default\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)?\s*\(/.exec(importedSource)
        : null;
      const found = defaultMatch?.[1]
        ? definition(importedSource, defaultMatch[1], true)
        : imported.exported === 'default'
          ? null
          : definition(importedSource, imported.exported, true);
      if (found) return {
        ...event, handlerFile: candidate, handlerLine: found.line,
        handlerSnippet: found.snippet, steps: found.steps,
      };
    }
    return event;
  }));
}
