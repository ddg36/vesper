// Run: node --experimental-strip-types ui/src/modules/ai-chat/scripts/canvas/files.test.ts
import assert from 'node:assert/strict';
import { BRIDGE, compose, elementLines, kindOf, langOfFile, linesLabel, linesOf, withLines } from './files.ts';

assert.equal(kindOf('site/landing.HTML'), 'html');
assert.equal(kindOf('landing.css'), 'css');
assert.equal(kindOf('app.mjs'), 'js');
assert.equal(kindOf('pitch.slides.md'), 'slides');
assert.equal(kindOf('notes.md'), 'md');
assert.equal(kindOf('sales.csv'), 'csv');
assert.equal(kindOf('flow.mmd'), 'mmd');
assert.equal(kindOf('shots/moon-01.webp'), 'image');
assert.equal(kindOf('main.rs'), 'code');
assert.equal(langOfFile('ui/Button.tsx'), 'tsx');
assert.equal(langOfFile('notes.txt'), 'text');

// Siblings are inlined whether the page links them or not, links removed;
// the bridge runs before anything else.
const page = compose([
  { path: 'landing.html', text: '<html><head><link rel="stylesheet" href="./landing.css"></head><body><h1>Hi</h1><script src="landing.js"></script></body></html>' },
  { path: 'landing.css', text: 'h1 { color: red }' },
  { path: 'landing.js', text: 'document.title = "a$&b"' },
])!;
assert.ok(!page.includes('<link') && !page.includes('src="landing.js"'), page);
assert.ok(page.indexOf(BRIDGE) < page.indexOf('<style data-file="landing.css">'), 'the bridge comes first');
assert.ok(page.indexOf('<style data-file="landing.css">') < page.indexOf('</head>'));
assert.ok(page.indexOf('<script data-file="landing.js">') > page.indexOf('<h1'));
assert.ok(page.indexOf('<script data-file="landing.js">') < page.indexOf('</body>'));
assert.ok(page.includes('"a$&b"'), 'a $& in the code stays as written');
assert.ok(page.includes('<h1 data-vl="1">'), 'elements know their line');

// A bare fragment (a <header>, no <head>) still gets the bridge, then its style.
const bare = compose([{ path: 'a.html', text: '<header>x</header>' }, { path: 'a.css', text: 'p{}' }])!;
assert.ok(bare.startsWith(`<script>${BRIDGE}</script><style data-file="a.css">`), bare.slice(0, 80));
assert.equal(compose([{ path: 'a.css', text: '' }]), null);

// Lines on opening tags only, never inside scripts, styles or comments.
const marked = withLines('<!doctype html>\n<div class="a">\n  <p>hi <b>you</b></p>\n  <!-- <span> -->\n  <script>if (a <b) x()</script>\n</div>');
assert.equal(marked, '<!doctype html>\n<div data-vl="2" class="a">\n  <p data-vl="3">hi <b data-vl="3">you</b></p>\n  <!-- <span> -->\n  <script data-vl="5">if (a <b) x()</script>\n</div>');
const multi = withLines('<style>\n.a { }\n</style><p>x</p>');
assert.equal(multi, '<style data-vl="1">\n.a { }\n</style><p data-vl="3">x</p>');

// An element spans from its opening tag to its matching closing tag.
const html = '<main>\n  <section>\n    <section>\n      <p>x</p>\n    </section>\n  </section>\n  <img src="a.png">\n</main>';
assert.deepEqual(elementLines(html, 2, 'section'), { from: 2, to: 6 });
assert.deepEqual(elementLines(html, 3, 'section'), { from: 3, to: 5 });
assert.deepEqual(elementLines(html, 4, 'p'), { from: 4, to: 4 });
assert.deepEqual(elementLines(html, 7, 'img'), { from: 7, to: 7 });
assert.deepEqual(elementLines(html, 1, 'main'), { from: 1, to: 8 });

const text = 'one\ntwo\nthree\nfour';
assert.deepEqual(linesOf(text, 4, 7), { from: 2, to: 2 });
assert.deepEqual(linesOf(text, 4, 14), { from: 2, to: 3 }, 'ending right after a newline keeps the line before');
assert.deepEqual(linesOf(text, 0, text.length), { from: 1, to: 4 });
assert.deepEqual(linesOf(text, 5, 5), { from: 2, to: 2 });
assert.equal(linesLabel({ from: 3, to: 3 }), '3');
assert.equal(linesLabel({ from: 40, to: 58 }), '40–58');
console.log('files ok');
