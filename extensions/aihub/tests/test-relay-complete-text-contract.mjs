import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const providers = ['chatgpt', 'gemini', 'deepseek', 'qwen', 'grok', 'kimi', 'poe'];

for (const provider of providers) {
  const source = read(`extensions/aihub/content-scripts/relay/providers/relay-${provider}.js`);
  assert.doesNotMatch(source, /let best\s*=.*length\s*=\s*-1|let length\s*=\s*-1/,
    `${provider} no debe volver a elegir sólo el bloque más largo`);
}

const core = read('extensions/aihub/content-scripts/relay/relay-core.js');
assert.match(core, /const md = contenidoCapturado \|\| markdownMedido/,
  'cada chunk debe respetar la lectura especializada del proveedor');
assert.match(core, /lastMd = String\(textOf\(current\)/,
  'la respuesta final debe conservar tools ocultas rescatadas por el adaptador');

console.log('OK — relays: contrato de texto completo y lectura especializada hasta el final');
