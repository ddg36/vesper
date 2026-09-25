import assert from 'node:assert/strict';
import fs from 'node:fs';

const shell = fs.readFileSync('ui/components/ToolShell.js', 'utf8');
const css = fs.readFileSync('ui/components/tool-shell.css', 'utf8');
const barrel = fs.readFileSync('ui/components/index.js', 'utf8');
const live = fs.readFileSync('ui/lab-components/deml/style-builder/view/live-code.js', 'utf8');

assert.match(shell, /export function CompactTitle\(/);
assert.match(css, /\.compact-title\{/);
assert.match(css, /text-overflow:ellipsis/);
assert.match(barrel, /CompactTitle/);
assert.match(live, /<\$\{CompactTitle\}/);
assert.doesNotMatch(live, /lc-brand-mark/);
console.log('VESPER_COMPACT_TITLE_OK');
