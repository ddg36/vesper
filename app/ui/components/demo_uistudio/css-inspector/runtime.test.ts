import assert from 'node:assert/strict';
import { inspectComputedCss, cssRuntimeMarkdown } from './runtime.ts';

const cssRule = { type: 1, selectorText: '.card', style: { cssText: 'color: red;' } };
const preview = {
  defaultView: {
    getComputedStyle: () => ({ getPropertyValue: (name: string) => name === 'color' ? 'rgb(255, 0, 0)' : '' }),
    CSS: { escape: (name: string) => name },
    matchMedia: () => ({ matches: true }),
  },
  styleSheets: [
    { href: 'http://localhost/style.css', cssRules: [cssRule] },
    { href: 'https://external.invalid/private.css', get cssRules() { throw new Error('CORS'); } },
  ],
};
const el = {
  ownerDocument: preview, tagName: 'DIV', id: 'main', classList: ['card'],
  matches: (selector: string) => selector === '.card',
} as unknown as Element;
const snapshot = inspectComputedCss(el, { file: 'src/View.tsx', line: 18 });
assert.equal(snapshot.element, 'div#main.card');
assert.equal(snapshot.computed.color, 'rgb(255, 0, 0)');
assert.equal(snapshot.matchedRules.length, 1);
assert.equal(snapshot.matchedRules[0].selector, '.card');
const md = cssRuntimeMarkdown(snapshot);
assert.ok(md.includes('\n- **Element:** `div#main.card`'), 'real Markdown newlines');
assert.ok(md.includes('src/View.tsx:18'));
assert.ok(md.includes('http://localhost/style.css'));
