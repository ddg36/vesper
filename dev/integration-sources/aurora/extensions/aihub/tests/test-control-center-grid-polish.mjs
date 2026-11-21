import assert from 'node:assert/strict';
import fs from 'node:fs';

const view = fs.readFileSync('ui/modules/aurora/view/aurora.js', 'utf8');

assert.match(view, /selectedGridProgressPct/);
assert.match(view, /Operación de misión/);
assert.match(view, /Siguiente acción/);
assert.match(view, /Writer actual/);
assert.match(view, /Nodos de misión/);
assert.match(view, /width:\$\{selectedGridProgressPct\}%/);
assert.match(view, /background:var\(--aurora-accent\)/);
assert.match(view, /color-mix\(in srgb,var\(--aurora-accent\) 34%,var\(--aurora-border\)\)/);
assert.match(view, /Ejecutar siguiente step/);

console.log('CONTROL_CENTER_GRID_POLISH_OK');
