// Ante 2+ tools sueltas, Vesper ahora las fusiona en un multi_tool y ejecuta
// el batch, en vez de rechazar el turno.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { globalThis: null, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(
  'extensions/aihub/content-scripts/vigilia/limites.js', 'utf8'), ctx);
vm.runInContext(readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js',
  'utf8'), ctx);
const { validar } = ctx.__vigiliaValidar;
const { BATCH_MAX } = ctx.VIGILIA_LIMITES;
const fence = raw => `\`\`\`json\n${raw}\n\`\`\``;

// --- caso real: read + grep sueltos, cada uno en su fence ---
const real = `Voy a agregar un comando. Primero reviso las constantes.

\`\`\`json
{"tool":"read","args":{"path":"C:/games/l4d2/[vesper]tank_abilities.sp","offset":398,"limit":45}}
\`\`\`
\`\`\`json
{"tool":"grep","args":{"pattern":"BOT_CMD_ATTACK|TANK_CLASS","path":"C:/games/l4d2/[vesper]tank_abilities.sp","limit":80}}
\`\`\``;

const r = validar(real);
assert.equal(r.ok, true, `dos tools sueltas de solo lectura deben fusionarse, dio: ${JSON.stringify(r)}`);
assert.equal(r.tool, 'multi_tool');
assert.equal(r.mode, 'parallel', 'solo lectura debe fusionarse en parallel');
assert.equal(r.tools.length, 2);
assert.deepEqual([...r.tools.map(t => t.tool)], ['read', 'grep']);
assert.equal(r.repairKind, 'standalone_merge');
assert.match(r.reparado, /^standalone_tools_merged:2/);
assert.equal(r.tools[0].args.offset, 398);
assert.equal(r.tools[1].args.pattern, 'BOT_CMD_ATTACK|TANK_CLASS');

// El sobre fusionado debe ser valido en sí mismo (round-trip).
const sobre = JSON.stringify({ mode: r.mode, tools: r.tools });
const rr = validar(fence(sobre));
assert.equal(rr.ok, true, `el sobre fusionado debe ser valido, dio: ${rr.error}`);
assert.equal(rr.tool, 'multi_tool');
assert.equal(rr.mode, 'parallel');
assert.equal(rr.tools.length, 2);

// --- ids unicos cuando la tool se repite ---
const dosReads = validar(fence('{"tool":"read","args":{"path":"/a"}}') + '\n' + fence('{"tool":"read","args":{"path":"/b"}}'));
assert.equal(dosReads.ok, true);
assert.deepEqual([...dosReads.tools.map(t => t.id)], ['read', 'read-2'], 'ids deben ser unicos');

// --- una mutación fuerza sequence ---
const edicion = validar(fence('{"tool":"read","args":{"path":"/a"}}') + '\n' + fence('{"tool":"write","args":{"path":"/a","content":"x"}}'));
assert.equal(edicion.ok, true);
assert.equal(edicion.mode, 'sequence', 'edición+lectura debe ir en sequence');

// --- más de BATCH_MAX: sigue sin poder batchear, hay que decirlo ---
const demas = Array.from({ length: BATCH_MAX + 1 }, (_, i) => fence(`{"tool":"read","args":{"path":"/f${i}"}}`)).join('\n');
const rMas = validar(demas);
assert.equal(rMas.ok, false);
assert.match(rMas.error, /between 2 and \d+ tools/);
assert.doesNotMatch(rMas.error, /batch is exactly/, 'no debe sugerir un sobre invalido');

// --- un multi_tool válido entre bloques sueltos: se ejecuta ESE, sin fusionar
// ni inventar sobres. Los bloques sueltos alrededor se ignoran.
const mezcla = validar(fence('{"mode":"parallel","tools":[{"id":"a","tool":"read","args":{}},{"id":"b","tool":"read","args":{}}]}') + '\n'
  + fence('{"tool":"grep","args":{"pattern":"x"}}'));
assert.equal(mezcla.ok, true, 'un multi_tool válido debe ejecutarse aunque haya bloques sueltos');
assert.equal(mezcla.tool, 'multi_tool');
assert.equal(mezcla.repairKind, 'batch_kept_amongst_loose');
assert.deepEqual([...mezcla.tools.map(t => t.tool)], ['read', 'read'], 'corre el batch, ignora el grep suelto');

// --- dos batches distintos SÍ son ambiguos: se rechaza ---
const dosBatches = validar(
  fence('{"mode":"parallel","tools":[{"tool":"read","args":{"path":"/a"}},{"tool":"read","args":{"path":"/b"}}]}') + '\n'
  + fence('{"mode":"sequence","tools":[{"tool":"grep","args":{"pattern":"x"}},{"tool":"read","args":{"path":"/c"}}]}'));
assert.equal(dosBatches.ok, false, 'dos multi_tool distintos no se ejecutan a ciegas');

// --- una sola tool sigue pasando igual ---
assert.equal(validar(fence('{"tool":"read","args":{"path":"/a"}}')).ok, true);

console.log('SUGERENCIA_BATCH_OK');
