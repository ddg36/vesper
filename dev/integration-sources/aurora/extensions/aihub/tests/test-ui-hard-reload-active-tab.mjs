import assert from 'node:assert/strict';
import fs from 'node:fs';

const footer = fs.readFileSync('ui/components/footer/registry.js', 'utf8');

assert.match(footer, /import \{[^}]*activeTab[^}]*\} from '\.\.\/\.\.\/store\.js';/,
  'el footer debe leer la vista activa real del store');
assert.match(footer, /url\.searchParams\.set\('tab', activeTab\.value\)/,
  'hard reload debe sincronizar ?tab= con la vista activa antes de navegar');
assert.match(footer, /url\.searchParams\.set\('_r', Date\.now\(\)\)/,
  'hard reload debe conservar su cache-buster');
assert.doesNotMatch(footer, /localStorage|sessionStorage|chrome\.storage/,
  'hard reload no debe depender de storage del navegador');

console.log('AURORA_UI_HARD_RELOAD_ACTIVE_TAB_OK');
