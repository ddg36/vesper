import assert from 'node:assert/strict';
import { parseNativePage } from './spec.ts';

const landing = {
  version: 2, theme: 'forest', title: 'In-chat landing', components: [
    { type: 'nav', brand: 'IRIS', links: [{ label: 'Features', target: 'features' }] },
    { type: 'hero', title: 'Grow with confidence', accent: 'Today', actions: [
      { type: 'button', label: 'Explore', variant: 'primary', action: { type: 'anchor', target: 'features' } },
    ], aside: [{ type: 'card', icon: 'spark', title: 'Detail', description: 'Works in chat', children: [] }] },
    { type: 'section', id: 'features', title: 'Features', children: [
      { type: 'grid', columns: 2, children: [
        { type: 'card', icon: 'palette', title: 'Visual', children: [] },
        { type: 'tabs', tabs: [
          { label: 'One', children: [{ type: 'text', text: 'First' }] },
          { label: 'Two', children: [{ type: 'text', text: 'Second' }] },
        ] },
        { type: 'faq', items: [{ question: 'Does it work?', answer: 'Yes.' }] },
      ] },
    ] },
  ],
};
const parsed = parseNativePage(landing);
assert.ok(parsed, 'valid native landing parses');
assert.equal(parsed.version, 2);
assert.equal(parsed.theme, 'forest');
assert.equal(parsed.components[0].type, 'nav');
assert.equal(parsed.components[2].id, 'features');

assert.equal(parseNativePage({ ...landing, components: [
  { type: 'button', label: 'Bad', action: { type: 'link', url: 'javascript:alert(1)' } },
] }), null, 'rejects unsafe URL schemes');
assert.equal(parseNativePage({ ...landing, components: [
  { type: 'button', label: 'Bad', action: { type: 'anchor', target: 'notFound' } },
] }), null, 'rejects unknown anchor target');
assert.equal(parseNativePage({ ...landing, components: [
  { type: 'section', id: 'repeat', children: [] }, { type: 'section', id: 'repeat', children: [] },
] }), null, 'rejects duplicate IDs');
assert.equal(parseNativePage({ ...landing, components: [
  { type: 'section', id: '<svg onload=alert(1)>', children: [] },
] }), null, 'rejects unsafe identifiers');
assert.equal(parseNativePage({ ...landing, components: [
  { type: 'rawHTML', html: '<script>alert(1)</script>' },
] }), null, 'rejects HTML execution nodes');
assert.equal(parseNativePage({ ...landing, components: [
  { type: 'grid', columns: 99, children: [] },
] }), null, 'rejects unlimited columns');
assert.equal(parseNativePage({ ...landing, components: Array.from({ length: 17 }, (_, i) => (
  { type: 'text', text: 'item ' + i }
)) }), null, 'rejects excessive top-level components');
assert.equal(parseNativePage({ ...landing, components: [
  { type: 'grid', children: Array.from({ length: 13 }, (_, i) => ({ type: 'text', text: 'item ' + i })) },
] }), null, 'rejects excessive nested children');
const safeText = parseNativePage({ version: 2, components: [
  { type: 'text', text: '<script>bad()</script>' },
] });
assert.equal(safeText?.components[0]?.text, '<script>bad()</script>', 'text stays literal data to be escaped by Preact');
const validLink = parseNativePage({version: 2, components: [
  { type: 'button', label: 'Docs', action: { type: 'link', url: 'https://example.org/docs' } },
]});
assert.ok(validLink, 'https link is allowed');
console.log('native page schema: ok');
