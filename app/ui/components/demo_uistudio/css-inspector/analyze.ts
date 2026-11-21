// Shared source-only CSS rule inventory and surgical editing for UI Studio,
// Canvas and Hand-made. Edits operate only on explicit user-changed values.
import type { CssVisualStyle } from './CssInspector.tsx';

export interface CssRuleSummary {
  id: string;
  selector: string;
  file: string;
  line: number;
  from: number;
  to: number;
  body: string;
  value: CssVisualStyle;
}

const get = (body: string, property: string) => {
  const re = new RegExp('(?:^|;)\\s*' + property + '\\s*:\\s*([^;]+)', 'i');
  return re.exec(body)?.[1]?.trim().replace(/\s*!important\s*$/i, '') ?? '';
};
const color = (raw: string, fallback: string) =>
  /^#[\da-f]{3,4}(?:[\da-f]{3,4})?$/i.test(raw) ? raw.toLowerCase() : fallback;
const px = (raw: string, fallback: number) => {
  const m = /^(\d+(?:\.\d+)?)px$/i.exec(raw);
  return m ? Math.round(Number(m[1])) : fallback;
};
const withoutComments = (value: string) => value.replace(/\/\*[\s\S]*?\*\//g, '').trim();

/** CSS-aware block walking: preserve @media/@supports children while never
 * exposing keyframes, @font-face or other at-rules as ordinary selectors.
 * No silent rule cap. Strings, comments and parentheses do not split blocks. */
export function cssRuleSummaries(text: string, file: string): CssRuleSummary[] {
  const found: CssRuleSummary[] = [];
  type Block = {
    from: number; open: number; prelude: string;
    keyframes: boolean; atRule: boolean; nested: boolean;
  };
  const stack: Block[] = [];
  let start = 0;
  let quote = '';
  let escaped = false;
  let comment = false;
  let parens = 0;

  for (let i = 0; i < text.length; i++) {
    const c = text[i], next = text[i + 1];
    if (comment) {
      if (c === '*' && next === '/') { comment = false; i++; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (c === '\\') { escaped = true; continue; }
      if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && next === '*') { comment = true; i++; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '(') { parens++; continue; }
    if (c === ')') { parens = Math.max(0, parens - 1); continue; }
    if (parens) continue;
    if (c === ';') { start = i + 1; continue; }
    if (c === '{') {
      const prelude = withoutComments(text.slice(start, i));
      if (stack.length) stack[stack.length - 1].nested = true;
      const parentKeyframes = stack.some(x => x.keyframes);
      stack.push({
        from: start, open: i, prelude,
        keyframes: parentKeyframes || /^@(?:-\w+-)?keyframes\b/i.test(prelude),
        atRule: prelude.startsWith('@'), nested: false,
      });
      start = i + 1;
      continue;
    }
    if (c === '}') {
      const block = stack.pop();
      if (block && !block.atRule && !block.keyframes && !block.nested && block.prelude) {
        const body = text.slice(block.open + 1, i);
        // Ignore preceding comments/whitespace when reporting the source line.
        const preludeWithSpaces = text.slice(block.from, block.open)
          .replace(/\/\*[\s\S]*?\*\//g, m => ' '.repeat(m.length));
        const firstCode = preludeWithSpaces.search(/\S/);
        const selectorAt = block.from + Math.max(0, firstCode);
        found.push({
          id: String(block.open), selector: block.prelude, file,
          line: text.slice(0, selectorAt).split(/\r?\n/).length,
          from: block.from, to: i + 1, body,
          value: {
            background: color(get(body, 'background-color') || get(body, 'background'), '#64748b'),
            color: color(get(body, 'color'), '#ffffff'),
            padding: px(get(body, 'padding'), 12),
            radius: px(get(body, 'border-radius'), 8),
            fontSize: px(get(body, 'font-size'), 16),
          },
        });
      }
      start = i + 1;
    }
  }
  return found;
}

/** Changes only an explicitly selected declaration. Preserve !important and
 * preceding fallback declarations; use the last important declaration if any. */
export function patchCssRule(source: string, rule: CssRuleSummary, before: CssVisualStyle, after: CssVisualStyle): string {
  const edits: [keyof CssVisualStyle, string, (v: string | number) => string][] = [
    ['background', 'background-color', v => String(v)],
    ['color', 'color', v => String(v)],
    ['padding', 'padding', v => v + 'px'],
    ['radius', 'border-radius', v => v + 'px'],
    ['fontSize', 'font-size', v => v + 'px'],
  ];
  let body = rule.body;
  for (const [key, prop, format] of edits) {
    if (before[key] === after[key]) continue;
    const re = new RegExp('(^|;)\\s*(' + prop + ')\\s*:\\s*([^;]+)', 'gim');
    const matches = [...body.matchAll(re)];
    const selected = [...matches].reverse().find(m => /!important\s*$/i.test(m[3])) ?? matches.at(-1);
    const formatted = format(after[key]);
    if (selected && selected.index !== undefined) {
      const old = selected[0];
      const important = /!important\s*$/i.exec(selected[3]);
      const replacement = selected[1] + ' ' + selected[2] + ': ' + formatted +
        (important ? ' ' + important[0].trim() : '');
      body = body.slice(0, selected.index) + replacement + body.slice(selected.index + old.length);
    } else {
      body = body.trimEnd() + (body.trimEnd().endsWith(';') ? '' : ';') + '\n  ' + prop + ': ' + formatted + ';\n';
    }
  }
  // A stale selection never writes into a different block.
  if (source.slice(rule.from, rule.to).indexOf(rule.body) < 0) return source;
  return source.slice(0, rule.from) +
    source.slice(rule.from, rule.to).replace(rule.body, body) + source.slice(rule.to);
}
