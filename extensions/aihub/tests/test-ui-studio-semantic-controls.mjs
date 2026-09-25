import assert from 'node:assert/strict';
import fs from 'node:fs';

const live = fs.readFileSync('ui/lab-components/deml/style-builder/view/live-code.js', 'utf8');
const studio = fs.readFileSync('ui/lab-components/deml/style-builder/view/style-builder.js', 'utf8');
const tool = fs.readFileSync('src/tools/ui_studio.py', 'utf8');

for (const value of ['save', 'copy_link', 'open_page']) assert.ok(live.includes(`control.action === '${value}'`));
for (const value of ['desktop', 'fullhd', '1440px', '1920px']) assert.ok(tool.includes(value));
assert.match(studio, /command\.newSession === true/);
assert.match(tool, /"new_session": "newSession"/);
assert.match(tool, /"action": "action"/);
console.log('VESPER_UI_STUDIO_SEMANTIC_CONTROLS_OK');
