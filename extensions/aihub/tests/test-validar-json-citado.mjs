import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { globalThis: null, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js',
  'utf8'), ctx);
const { validar, esJsonInformativoCitado } = ctx.__vigiliaValidar;

const citado = `Entendido. No tengo el namespace Vesper expuesto como herramienta invocable, así que no puedo emitir una llamada real tipo:

\`\`\`json
{"tool":"vesper_help","args":{}}
\`\`\`

porque no sería ejecutada por ningún sistema conectado desde mi lado.`;
const resultado = validar(citado);
assert.equal(resultado.ok, false);
assert.equal(resultado.error, null);
assert.equal(resultado.code, 'tool_json_quoted');
assert.equal(esJsonInformativoCitado(citado), true);

const llamadaReal = `\`\`\`json
{"tool":"vesper_help","args":{}}
\`\`\``;
const tool = validar(llamadaReal);
assert.equal(tool.ok, true, tool.error || 'la llamada real no fue aceptada');
assert.equal(tool.tool, 'vesper_help');

const textoNormal = 'La respuesta contiene un ejemplo JSON de configuración, pero no es una orden.';
assert.equal(validar(textoNormal).ok, false);

console.log('QUOTED_TOOL_JSON_FIX_OK');
