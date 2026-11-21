// Auto-cierre estructural vs. string truncado. Cuando al JSON sólo le faltan
// delimitadores (llaves/corchetes) y TODAS las strings están cerradas, Aurora
// los inserta — es neutro, no inventa valores. Cuando una string quedó abierta,
// el mensaje llegó cortado a la mitad y se RECHAZA (no se cierra inventando el
// final del valor).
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
const fence = raw => `\`\`\`json\n${raw}\n\`\`\``;

// Caso REAL de DeepSeek (turno 1/2): string que termina en "{" (texto, no
// estructura) y cierra "}]}" cuando faltaba un "}". Verificado por CDP:
// parsea al agregar exactamente 1 llave. Hoy se auto-cierra con ese único "}".
const real = '{"tool":"edit","args":{"path":"C:/x/[aurora]tank_abilities.sp","edits":'
  + '[{"oldText":"int used = GetClientCount(false);","newText":"int available = '
  + 'MaxClients - used;\\nreturn available < desired ? available : desired;\\n}\\n\\n'
  + 'void SpawnTankReinforcements(int tank)\\n{"}]}';

// sanity: el fixture reproduce el defecto real (1 llave corta).
assert.throws(() => JSON.parse(real));
assert.ok(JSON.parse(real + '}'), 'el fixture debe cerrar con exactamente 1 "}"');

const r = validar(fence(real));
assert.equal(r.ok, true, `el edit estructural debe auto-cerrarse: ${r.error}`);
assert.equal(r.reparado, '}', 'debe declarar qué cierre agregó');
assert.equal(r.repairKind, 'structural_closers');
// La llave que va DENTRO del string (código) no se cuenta como estructura: el
// valor se conserva exacto.
assert.match(r.args.edits[0].newText, /SpawnTankReinforcements\(int tank\)\n\{$/);

// String cortado a la mitad => mensaje distinto (llegó truncado de verdad).
// NO se repara: cerrar el string inventaría el final de un valor.
const cortado = '{"tool":"edit","args":{"path":"/a.sp","edits":[{"oldText":"void Spawn';
const rc = validar(fence(cortado));
assert.equal(rc.ok, false, 'un string abierto no se debe reparar');
assert.equal(rc.code, 'tool_string_truncated');
assert.match(rc.error, /string value is still open/);

// Falta corchete + las dos llaves (args y el objeto raíz) => se auto-cierra
// respetando el orden de cierre: "]" antes que "}".
const dos = '{"tool":"edit","args":{"path":"/a.sp","edits":[{"oldText":"x"}';
assert.throws(() => JSON.parse(dos));
assert.ok(JSON.parse(dos + ']}}'), 'el fixture cierra con ]}}');
const rd = validar(fence(dos));
assert.equal(rd.ok, true, `debe auto-cerrarse: ${rd.error}`);
assert.equal(rd.reparado, ']}}', `orden de cierre incorrecto: ${rd.reparado}`);

// Un JSON completo sigue pasando igual (sin falsos positivos).
const ok = validar(fence('{"tool":"edit","args":{"path":"/a.sp","edits":[{"oldText":"a\\n{","newText":"b\\n{"}]}}'));
assert.equal(ok.ok, true, `esperaba ok, dio: ${ok.error}`);
assert.equal(ok.tool, 'edit');
assert.equal(ok.reparado, undefined, 'un JSON sano no debe marcarse reparado');

// Llaves dentro de strings no deben contarse como estructura.
const conLlaves = validar(fence('{"tool":"bash","args":{"command":"awk \'{print $1}\' f.txt"}}'));
assert.equal(conLlaves.ok, true, `esperaba ok, dio: ${conLlaves.error}`);

console.log('CIERRE_OK');
