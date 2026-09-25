import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const deepseek = read('extensions/aihub/content-scripts/relay/providers/relay-deepseek.js');
const cdp = read('extensions/aihub/background/cdp-deliver.js');

assert.match(deepseek, /const inDocumentOrder = nodes => \[\.\.\.nodes\]\.sort/,
  'DeepSeek debe normalizar los turnos al orden real del documento');
assert.match(deepseek,
  /return inDocumentOrder\(outermost\([\s\S]*thinkingVisibles[\s\S]*\)\);/,
  'la mezcla de respuestas finales y thinking debe reordenarse después de deduplicar');
assert.match(cdp, /const turno = turnos\.at\(-1\) \|\| null/,
  'el snapshot CDP debe consumir el último turno ya normalizado');

console.log('OK — DeepSeek: thinking y respuesta visible conservan orden DOM para CDP');
