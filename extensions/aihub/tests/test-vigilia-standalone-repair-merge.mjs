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
console.log(JSON.stringify({
  ok: r.ok,
  tool: r.tool,
  mode: r.mode,
  tools: r.tools?.map(t => t.tool),
  repairKind: r.repairKind,
  reparado: r.reparado,
  code: r.code,
  error: r.error,
}, null, 2));

assert.equal(r.ok, true, `debe fusionar y reparar: ${JSON.stringify(r)}`);
assert.equal(r.tool, 'multi_tool');
assert.equal(r.mode, 'sequence');
assert.equal(r.tools.length, 4);
assert.match(r.reparado, /^standalone_tools_merged:4\+structural_closers:/);

// Caso reportado: DeepSeek emite 2 edits sueltos sobre el MISMO archivo, el
// segundo sin la "}" final. Vesper debe fusionar y correr los dos, no cortar
// al primero ni ejecutar solo el segundo.
const dosEdits = [
  'Primero la constante, después validarSobre.',
  f('{"tool":"edit","args":{"path":"/x/validar.js","oldText":"a","newText":"const MAX_BATCH_TOOLS = 32;"}}'),
  f('{"tool":"edit","args":{"path":"/x/validar.js","oldText":"b","newText":"> MAX_BATCH_TOOLS"}'),
].join('\n');
const r2 = validar(dosEdits);
assert.equal(r2.ok, true, `2 edits sueltos deben fusionarse: ${JSON.stringify(r2)}`);
assert.equal(r2.tool, 'multi_tool');
assert.equal(r2.mode, 'sequence');
assert.deepEqual([...r2.tools.map(t => t.tool)], ['edit', 'edit']);
assert.match(r2.reparado, /^standalone_tools_merged:2\+structural_closers:\}/);

// Un multi_tool válido rodeado de bloques sueltos (el modelo escribe el batch
// y además repite sus hijos): Vesper ejecuta el batch, no rechaza el turno.
const conBatch = [
  'Voy a correr esto:',
  f('{"mode":"parallel","tools":[{"id":"g","tool":"grep","args":{"path":"/x","pattern":"a|b|c"}},{"id":"b","tool":"bash","args":{"command":"node --check /x && echo ok || echo FAIL"}}]}'),
  'O sea:',
  f('{"tool":"grep","args":{"path":"/x","pattern":"a|b|c"}}'),
  f('{"tool":"bash","args":{"command":"node --check /x && echo ok || echo FAIL"}}'),
].join('\n');
const rb = validar(conBatch);
assert.equal(rb.ok, true, `el multi_tool válido debe ejecutarse: ${JSON.stringify(rb)}`);
assert.equal(rb.tool, 'multi_tool');
assert.equal(rb.mode, 'parallel');
assert.equal(rb.repairKind, 'batch_kept_amongst_loose');
assert.deepEqual([...rb.tools.map(t => t.tool)], ['grep', 'bash']);

console.log('STANDALONE_REPAIR_MERGE_OK');
