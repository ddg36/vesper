import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');

assert.match(view, /selectedGridProgressPct/);
assert.match(view, /Operación de misión/);
assert.match(view, /Siguiente acción/);
assert.match(view, /Writer actual/);
assert.match(view, /Nodos de misión/);
assert.match(view, /width:\$\{selectedGridProgressPct\}%/);
assert.match(view, /background:var\(--vesper-accent\)/);
assert.match(view, /color-mix\(in srgb,var\(--vesper-accent\) 34%,var\(--vesper-border\)\)/);
assert.match(view, /Ejecutar siguiente step/);

console.log('CONTROL_CENTER_GRID_POLISH_OK');
