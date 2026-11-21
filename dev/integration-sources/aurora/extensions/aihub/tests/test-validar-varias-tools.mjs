// Varias tools en un mensaje: un objeto {"tool","args"} cada una, en orden, y
// una rota no impide que las demás corran. No existe sobre {mode,tools}.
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
const { MAX_TOOLS } = ctx.VIGILIA_LIMITES;
const fence = raw => `\`\`\`json\n${raw}\n\`\`\``;
const A = '{"tool":"read","args":{"path":"/a","offset":398}}';
const B = '{"tool":"grep","args":{"pattern":"BOT_CMD_ATTACK|TANK_CLASS","path":"/a"}}';
const C = '{"tool":"ls","args":{"path":"."}}';
const ROTA = '{"tool":"bash","args":{"command":"echo cortado';

// --- cada forma de escribir varias tools da el mismo resultado ---
const formas = {
  'un objeto por línea': fence(`${A}\n${B}`),
  'objetos con sangría': fence(`${JSON.stringify(JSON.parse(A), null, 2)}\n\n${JSON.stringify(JSON.parse(B), null, 2)}`),
  'un fence por tool': `${fence(A)}\n${fence(B)}`,
  'prosa entre fences': `Primero leo:\n${fence(A)}\nluego busco:\n${fence(B)}`,
};
for (const [nombre, texto] of Object.entries(formas)) {
  const r = validar(texto);
  assert.equal(r.ok, true, `${nombre}: ${JSON.stringify(r)}`);
  assert.equal(r.tool, undefined, `${nombre}: no hay tool contenedora`);
  assert.equal(r.mode, undefined, `${nombre}: no hay modo`);
  assert.deepEqual([...r.tools.map(t => t.tool)], ['read', 'grep'], `${nombre}: orden`);
  assert.equal(r.tools[0].args.offset, 398);
  assert.equal(r.tools[1].args.pattern, 'BOT_CMD_ATTACK|TANK_CLASS');
  assert.equal(r.code, 'tool_multiple');
  assert.equal(r.reparado, undefined, `${nombre}: es el formato correcto, no una reparación`);
  assert.deepEqual([...r.rejected], []);
}

// --- un array JSON de tools (ChatGPT lo emite así) es lo mismo que objetos seguidos ---
const ARRAY = `[\n  {\n    "tool": "read",\n    "args": {"path": "/a"}\n  },\n  {"tool": "grep", "args": {"pattern": "x", "path": "/a"}}\n]`;
for (const [nombre, texto] of [['array json', fence(ARRAY)], ['array sin etiqueta', `Texto.\n\n\`\`\`\n${ARRAY}\n\`\`\``]]) {
  const r = validar(texto);
  assert.equal(r.ok, true, `${nombre}: ${JSON.stringify(r)}`);
  assert.deepEqual([...r.tools.map(t => t.tool)], ['read', 'grep'], nombre);
}
const arrayRota = validar(fence(`[\n${ROTA}\n${B}\n]`));
assert.deepEqual([...arrayRota.tools.map(t => t.tool)], ['grep'], 'en un array, la rota tampoco frena a las demás');
assert.equal(arrayRota.rejected[0].n, 1);
assert.equal(validar(fence(`[${A}]`)).tool, 'read', 'un array de una tool es una tool');
assert.equal(validar(fence('[{"nombre":"a"},{"nombre":"b"}]')).ok, false, 'un array de datos ajenos no es una orden');

// --- varias tools en un bloque sin etiqueta json: sólo si TODO el bloque son tools ---
assert.deepEqual([...validar(`\`\`\`\n${A}\n${B}\n\`\`\``).tools.map(t => t.tool)], ['read', 'grep']);
assert.equal(validar(`\`\`\`bash\n${A}\n${B}\n\`\`\``).ok, false, 'un bloque de otro lenguaje es código');
assert.equal(validar(`\`\`\`\nconst a = ${A};\nconsole.log(a)\n\`\`\``).ok, false, 'JSON dentro de código no es una orden');
assert.equal(validar(`No puedo ejecutar herramientas; es sólo un ejemplo.\n\`\`\`\n${A}\n${B}\n\`\`\``).ok, false,
  'sin etiqueta json, la prosa de ejemplo gana');

// --- ids únicos cuando la tool se repite; el orden de escritura se conserva ---
const mismas = validar(fence('{"tool":"read","args":{"path":"/a"}}\n{"tool":"read","args":{"path":"/b"}}'));
assert.deepEqual([...mismas.tools.map(t => t.id)], ['read', 'read-2']);
const mezcla = validar(fence('{"tool":"write","args":{"path":"/a","content":"x"}}\n{"tool":"read","args":{"path":"/a"}}'));
assert.deepEqual([...mezcla.tools.map(t => t.tool)], ['write', 'read'], 'corren en el orden escrito');

// --- una rota no frena a las demás: se informa con su posición ---
for (const [nombre, texto, buenas, rota] of [
  ['rota al final', `${A}\n${ROTA}`, ['read'], 2],
  ['rota al principio', `${ROTA}\n${B}\n${C}`, ['grep', 'ls'], 1],
  ['rota en el medio', `${A}\n${ROTA}\n${C}`, ['read', 'ls'], 2],
]) {
  const r = validar(fence(texto));
  assert.equal(r.ok, true, `${nombre}: ${JSON.stringify(r)}`);
  assert.deepEqual([...r.tools.map(t => t.tool)], buenas, nombre);
  assert.equal(r.rejected.length, 1, nombre);
  assert.equal(r.rejected[0].n, rota, `${nombre}: posición de la rota`);
  assert.match(r.rejected[0].error, /string value is still open/, nombre);
}

// JSON con comillas sin escapar dentro de un valor: contenido, no se adivina.
const comillas = validar(fence(`${A}\n{"tool":"bash","args":{"command":"grep "x" f"}}\n${C}`));
assert.deepEqual([...comillas.tools.map(t => t.tool)], ['read', 'ls']);
assert.equal(comillas.rejected[0].n, 2);

// Si ninguna sirve no corre nada y el error las nombra a todas.
const todasRotas = validar(fence(`${ROTA}\n${ROTA.replace('cortado', 'otro')}`));
assert.equal(todasRotas.ok, false);
assert.equal(todasRotas.code, 'tool_multiple_invalid');
assert.match(todasRotas.error, /#1:[\s\S]*#2:/);

// --- más del tope: se dice claro, no se corre un subconjunto ---
const demas = Array.from({ length: MAX_TOOLS + 1 }, (_, i) => `{"tool":"read","args":{"path":"/f${i}"}}`).join('\n');
const rMas = validar(fence(demas));
assert.equal(rMas.ok, false);
assert.equal(rMas.code, 'tool_too_many');
assert.match(rMas.error, new RegExp(`limit is ${MAX_TOOLS}`));
assert.equal(validar(fence(demas.split('\n').slice(0, MAX_TOOLS).join('\n'))).tools.length, MAX_TOOLS);

// --- el mismo objeto repetido (render duplicado) cuenta una sola vez ---
assert.equal(validar(fence(`${A}\n${A}`)).tool, 'read');

// --- el sobre viejo ya no existe ---
const viejo = '{"mode":"parallel","tools":[{"tool":"read","args":{"path":"/a"}},{"tool":"ls","args":{"path":"."}}]}';
for (const texto of [viejo, '{"mode":"sequence","tools":[]}']) {
  const r = validar(fence(texto));
  assert.equal(r.ok, false);
  assert.match(r.error, /no longer exist/);
}
// ...y junto a tools buenas se informa sin frenarlas.
const viejoYBuena = validar(fence(`${viejo}\n${C}`));
assert.equal(viejoYBuena.ok, true);
assert.deepEqual([...viejoYBuena.tools.map(t => t.tool)], ['ls']);
assert.match(viejoYBuena.rejected[0].error, /no longer exist/);

// --- una sola tool sigue pasando igual, sin lista ---
const sola = validar(fence(A));
assert.equal(sola.ok, true);
assert.equal(sola.tool, 'read');
assert.equal(sola.tools, undefined);

console.log('VARIAS_TOOLS_OK');
