// Check: un ```json escrito DENTRO de un valor de string (la tool edita
// documentación o un fixture que habla de bloques json) no debe romper el
// escaneo de cercos. Antes elegía ese ```json interno y devolvía
// { ok:false, error:null }: el turno de ChatGPT quedaba congelado sin ejecutar.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { globalThis: null, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js',
  'utf8'), ctx);
const { validar, extraerBloquesJson, extraerFuenteEjecutable } = ctx.__vigiliaValidar;

const call = {
  tool: 'edit',
  args: {
    path: '/x/test-cdp-reprocess-widget-json.mjs',
    edits: [{
      oldText: 'OLD',
      newText: "assert.match(result.text, /```json[\\s\\S]*new-renderer\\.txt/,\n"
        + "  'CDP debe reconstruir el PRE nuevo como bloque JSON explícito');\n\n"
        + "console.log('CDP_REPROCESS_WIDGET_JSON_OK');",
    }],
  },
};
const md = 'Voy a ajustar el test.\n\n```json\n' + JSON.stringify(call) + '\n```';

const r = validar(md);
assert.equal(r.ok, true, `esperaba ok, dio: code=${r.code} error=${r.error}`);
assert.equal(r.tool, 'edit');
assert.equal(r.args.edits[0].newText, call.args.edits[0].newText);

assert.equal(extraerBloquesJson(md).length, 1);
assert.ok(extraerFuenteEjecutable(md).startsWith('{"tool":"edit"'));

// El ```json interno tampoco debe abrir un bloque cuando NO hay uno real.
assert.equal(validar('Ejemplo inline: `x` con ```json dentro de prosa.').ok, false);

// Dos bloques json reales de solo lectura se fusionan en un multi_tool, ya no
// se rechazan como standalone.
const dos = '```json\n{"tool":"read","args":{"path":"/a"}}\n```\n\n'
  + '```json\n{"tool":"read","args":{"path":"/b"}}\n```';
assert.equal(extraerBloquesJson(dos).length, 2);
const dosResultado = validar(dos);
assert.equal(dosResultado.ok, true, `esperaba fusión, dio: ${JSON.stringify(dosResultado)}`);
assert.equal(dosResultado.tool, 'multi_tool');
assert.equal(dosResultado.code, 'tool_multiple_standalone_merged');
assert.equal(dosResultado.mode, 'parallel');
assert.equal(dosResultado.tools.length, 2);

console.log('VALIDAR_FENCE_EN_STRING_OK');
