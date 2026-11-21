import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync('ui/lab-components/deml/style-builder/view/live-code.js', 'utf8');
const css = fs.readFileSync('ui/lab-components/deml/style-builder/style-builder.css', 'utf8');
const tool = fs.readFileSync('src/tools/ui_studio.py', 'utf8');

assert.match(js, /splitRatio/);
assert.match(js, /role="separator"/);
assert.match(js, /beginSplitResize/);
assert.match(js, /onSplitKeyDown/);
assert.match(js, /updateSplitRatio\(50/);
assert.match(css, /\.lc-splitter/);
assert.match(css, /cursor:\s*col-resize/);
assert.match(css, /cursor:row-resize/);
assert.match(css, /var\(--lc-split-ratio/);
assert.doesNotMatch(css, /@media \(max-width: 1180px\)[\s\S]{0,300}\.lc-main\.is-split/);
assert.match(tool, /"split_ratio": "splitRatio"/);
assert.match(tool, /"split_ratio": \{"type": "number", "minimum": 20, "maximum": 80/);
console.log('AURORA_LIVE_CODE_SPLIT_RESIZER_OK');
