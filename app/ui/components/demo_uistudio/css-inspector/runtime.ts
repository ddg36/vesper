// Read-only computed-style inspection for a selected element in UI Studio's
// own (same-origin) preview. The host decides when to inspect and what to do.
// This module does not access APIs, mutate the element, or run user scripts.
export interface CssMatchedRule { selector: string; cssText: string; source: string }
export interface CssRuntimeSnapshot {
  element: string; sourceFile?: string; sourceLine?: number;
  computed: Record<string, string>; matchedRules: CssMatchedRule[];
}
const PROPERTIES = [
  'display', 'position', 'color', 'background-color', 'font-family',
  'font-size', 'font-weight', 'line-height', 'padding', 'margin',
  'border-radius', 'border-color', 'border-width', 'gap', 'width', 'height',
  'grid-template-columns', 'flex-direction', 'align-items', 'justify-content',
] as const;

/** Cross-origin stylesheets may reject CSSOM reads. Skip them, not guess. */
export function inspectComputedCss(el: Element, origin?: { file: string; line: number }): CssRuntimeSnapshot {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  const computed: Record<string, string> = {};
  if (win) {
    const style = win.getComputedStyle(el);
    for (const property of PROPERTIES) computed[property] = style.getPropertyValue(property).trim();
  }
  const tag = el.tagName.toLowerCase();
  const escape = (value: string) => win?.CSS?.escape?.(value) ?? value.replace(/[^a-zA-Z0-9_-]/g, '_');
  const id = el.id ? '#' + escape(el.id) : '';
  const cls = [...el.classList].slice(0, 2).map(x => '.' + escape(x)).join('');
  const matchedRules: CssMatchedRule[] = [];
  const walk = (rules: CSSRuleList, source: string, depth = 0) => {
    if (depth > 6 || matchedRules.length >= 60) return;
    for (const rule of Array.from(rules)) {
      if (matchedRules.length >= 60) return;
      if (rule.type === 1) {
        const styleRule = rule as CSSStyleRule;
        try {
          if (el.matches(styleRule.selectorText)) {
            matchedRules.push({ selector: styleRule.selectorText, cssText: styleRule.style.cssText, source });
          }
        } catch { /* Pseudoelement and unsupported selectors are not DOM matches. */ }
        continue;
      }
      if ('cssRules' in rule) {
        const group = rule as CSSGroupingRule & { conditionText?: string; media?: MediaList };
        const media = (group as CSSMediaRule).media;
        if (media?.mediaText && win?.matchMedia && !win.matchMedia(media.mediaText).matches) continue;
        if (group.type === 12 && group.conditionText && win?.CSS?.supports && !win.CSS.supports(group.conditionText)) continue;
        try { walk(group.cssRules, source, depth + 1); } catch { /* Restricted stylesheet */ }
      }
    }
  };
  for (const sheet of Array.from(doc.styleSheets)) {
    try { walk(sheet.cssRules, sheet.href ?? 'inline stylesheet'); }
    catch { /* Cross-origin stylesheets do not expose CSSOM rules */ }
  }
  return { element: tag + id + cls, sourceFile: origin?.file, sourceLine: origin?.line, computed, matchedRules };
}

/** Browser-calculated values and accessible matched rule associations. */
export function cssRuntimeMarkdown(snapshot: CssRuntimeSnapshot): string {
  const text = [
    '### Selected preview element',
    '- **Element:** `' + snapshot.element + '`',
    ...(snapshot.sourceFile ? ['- **Component source:** `' + snapshot.sourceFile + ':' + (snapshot.sourceLine ?? 1) + '`'] : []),
    '',
    '**Computed values (browser):**',
    ...Object.entries(snapshot.computed).map(([property, value]) => '- `' + property + '`: `' + value + '`'),
    '',
    '**Matching CSSOM rules (not a cascade ranking):**',
    ...(snapshot.matchedRules.length ? snapshot.matchedRules.map(rule => '- `' + rule.selector + '` — ' + rule.source) : ['- No accessible stylesheet rules identified']),
  ];
  return text.join(String.fromCharCode(10));
}
