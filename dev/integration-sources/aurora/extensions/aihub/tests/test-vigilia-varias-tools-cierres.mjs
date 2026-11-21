// Varias tools donde a algunas sólo les faltan delimitadores: se reparan (sin
// tocar ningún valor) y corren todas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { globalThis: null, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js',
  'utf8'), ctx);
const { validar } = ctx.__vigiliaValidar;
const f = raw => '\n```json\n' + raw + '\n```';

const texto = [
  'Voy a ejecutar varias tools.',
  f('{"tool":"bash","args":{"command":"echo 1 OK"}}'),
  f('{"tool":"bash","args":{"command":"echo 2 ROTA"}'),
  f('{"tool":"bash","args":{"command":"echo 3 OK"}}'),
  f('{"tool":"bash","args":{"command":"echo 4 ROTA"}'),
].join('\n');

const r = validar(texto);
assert.equal(r.ok, true, `debe reparar y correr todas: ${JSON.stringify(r)}`);
assert.equal(r.tool, undefined);
assert.equal(r.tools.length, 4);
assert.deepEqual([...r.tools.map(t => t.args.command)],
  ['echo 1 OK', 'echo 2 ROTA', 'echo 3 OK', 'echo 4 ROTA'], 'ningún comando cambia');
assert.equal(r.reparado, '}}');
assert.equal(r.repairKind, 'structural_closers');

// Caso reportado: DeepSeek emite 2 edits sobre el MISMO archivo, el segundo
// sin la "}" final. Corren los dos, en orden; no se corta al primero ni se
// ejecuta sólo el segundo.
const dosEdits = [
  'Primero la constante, después validarSobre.',
  f('{"tool":"edit","args":{"path":"/x/validar.js","oldText":"a","newText":"const MAX_TOOLS = 32;"}}'),
  f('{"tool":"edit","args":{"path":"/x/validar.js","oldText":"b","newText":"> MAX_TOOLS"}'),
].join('\n');
const r2 = validar(dosEdits);
assert.equal(r2.ok, true, `2 edits deben correr: ${JSON.stringify(r2)}`);
assert.deepEqual([...r2.tools.map(t => t.tool)], ['edit', 'edit']);
assert.equal(r2.reparado, '}');

// Un string cortado NO se completa: esa tool se informa y las demás corren.
const cortada = validar([
  f('{"tool":"bash","args":{"command":"echo ok"}}'),
  f('{"tool":"bash","args":{"command":"rm -rf /tmp/cosa'),
].join('\n'));
assert.equal(cortada.ok, true);
assert.equal(cortada.tools.length, 1);
assert.equal(cortada.rejected[0].n, 2);

console.log('VARIAS_TOOLS_CIERRES_OK');
