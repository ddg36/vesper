import assert from 'node:assert/strict';
import fs from 'node:fs';

const studio = fs.readFileSync('ui/lab-components/deml/style-builder/view/style-builder.js', 'utf8');
const board = fs.readFileSync('ui/lab-components/deml/style-builder/view/pizarron.js', 'utf8');
const tool = fs.readFileSync('src/tools/ui_studio.py', 'utf8');

assert.match(studio, /__vesperUiStudioConstructorControllers/);
assert.match(studio, /command\.constructor/);
assert.match(studio, /command\.pizarron/);
assert.match(studio, /palette:\s*\{/);
assert.match(board, /__vesperUiStudioPizarronControllers/);
assert.match(board, /export_json/);
assert.match(board, /export_png/);
assert.match(board, /export_svg/);
assert.match(board, /importJson/);
assert.match(tool, /"constructor": \{"type": "object"/);
assert.match(tool, /"pizarron": \{"type": "object"/);
console.log('VESPER_UI_STUDIO_ALL_TOOLS_SEMANTIC_OK');
