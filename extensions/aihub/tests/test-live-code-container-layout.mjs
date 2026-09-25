import assert from 'node:assert/strict';
import fs from 'node:fs';

const live = fs.readFileSync('ui/lab-components/deml/style-builder/view/live-code.js', 'utf8');
const css = fs.readFileSync('ui/lab-components/deml/style-builder/style-builder.css', 'utf8');

assert.match(live, /lc-kind-switch/);
assert.match(live, /lc-view-controls/);
assert.match(live, /lc-actions/);
assert.match(css, /container-name:\s*live-code/);
assert.match(css, /@container live-code \(max-width: 430px\)/);
assert.doesNotMatch(css, /@media \(max-width: 720px\)[\s\S]{0,260}\.lc-main\.is-split/);
assert.match(css, /grid-template-areas:/);
assert.match(css, /\.lc-actions \.lc-action-label \{ display:none; \}/);
console.log('VESPER_LIVE_CODE_CONTAINER_LAYOUT_OK');
