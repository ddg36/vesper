// Auto-cierre: SOLO tools sin efecto, y respetando el orden de cierre.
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
const validarJson = raw => validar('```json\n' + raw + '\n```');

// --- SE REPARA: lectura a la que sólo le faltan cierres ---
let r = validarJson('{"tool":"grep","args":{"pattern":"GetAvailable","path":"/x.sp"}');
assert.equal(r.ok, true, `grep debia repararse: ${r.error}`);
assert.equal(r.tool, 'grep');
assert.equal(r.args.pattern, 'GetAvailable');
assert.equal(r.reparado, '}', 'debe declarar qué cierre agregó');

for (const t of ['read', 'ls', 'find', 'aurora_help']) {
  const x = validarJson(`{"tool":"${t}","args":{"path":"/a"}`);
  assert.equal(x.ok, true, `${t} debia repararse: ${x.error}`);
  assert.equal(x.tool, t);
}

// Orden de cierre correcto: array adentro => "]" antes que "}".
r = validarJson('{"tool":"read","args":{"path":"/a","lines":[1,2');
assert.equal(r.ok, true, `debia repararse: ${r.error}`);
assert.equal(r.reparado, ']}}', `orden incorrecto: ${r.reparado}`);
// JSON.stringify: el array viene del realm del vm, deepStrictEqual falla por prototipo.
assert.equal(JSON.stringify(r.args.lines), '[1,2]');

// También se reparan tools mutantes cuando TODAS sus cadenas están cerradas:
// añadir sólo delimitadores no cambia el comando ni inventa payload.
for (const t of ['edit', 'write', 'bash']) {
  const x = validarJson(`{"tool":"${t}","args":{"path":"/a.sp","oldText":"void f()\\n{"}`);
  assert.equal(x.ok, true, `${t} debia repararse sin alterar valores: ${x.error}`);
  assert.equal(x.args.oldText, 'void f()\n{');
  assert.equal(x.reparado, '}');
}

// El caso real de edit conserva las llaves que son texto dentro del string.
const real = '{"tool":"edit","args":{"path":"C:/x/[aurora]tank_abilities.sp","edits":'
  + '[{"oldText":"a","newText":"void SpawnTankReinforcements(int tank)\\n{"}]}';
r = validarJson(real);
assert.equal(r.ok, true, `el edit estructural debe repararse: ${r.error}`);
assert.equal(r.reparado, '}');
assert.equal(r.args.edits[0].newText, 'void SpawnTankReinforcements(int tank)\n{');

// Varias tools: si a la última sólo le faltan delimitadores, se repara.
r = validarJson('{"tool":"read","args":{"path":"/a"}}\n{"tool":"read","args":{"path":"/b"}');
assert.equal(r.ok, true, `la última tool debe auto-cerrarse: ${r.error}`);
assert.equal(r.tools.length, 2);
assert.equal(r.reparado, '}');

// Caso DeepSeek: cerró cada args, pero olvidó cerrar las tres primeras tools.
r = validarJson('{"id":"a","tool":"bash","args":{"command":"echo a"}\n'
  + '{"id":"b","tool":"bash","args":{"command":"echo b"}\n'
  + '{"id":"c","tool":"bash","args":{"command":"echo c"}\n'
  + '{"id":"d","tool":"bash","args":{"command":"echo d"}}');
assert.equal(r.ok, true, `las tools DeepSeek deben repararse: ${r.error}`);
assert.equal(r.reparado, '}}}');
assert.equal(r.tools.length, 4);
assert.equal(r.tools.map(item => item.args.command).join('|'), 'echo a|echo b|echo c|echo d');

// Con varias tools, una cadena abierta sigue siendo contenido truncado: esa no
// corre y se informa, las demás sí.
r = validarJson('{"tool":"bash","args":{"command":"echo ok"}}\n'
  + '{"id":"a","tool":"bash","args":{"command":"echo incompleto');
assert.equal(r.ok, true);
assert.equal(r.tools.length, 1, 'sólo la tool completa corre');
assert.equal(r.rejected.length, 1);
assert.equal(r.rejected[0].n, 2);
assert.match(r.rejected[0].error, /string value is still open/);

// String cortado a la mitad: nunca, ni siquiera en lectura (llegó truncado).
r = validarJson('{"tool":"read","args":{"path":"/very/long/pa');
assert.equal(r.ok, false, 'string abierto => truncado real, no reparar');
assert.match(r.error, /string value is still open/);

// --- sin falsos positivos ---
r = validarJson('{"tool":"read","args":{"path":"/a"}}');
assert.equal(r.ok, true);
assert.equal(r.reparado, undefined, 'un JSON sano no debe marcarse reparado');

r = validarJson('{"tool":"bash","args":{"command":"awk \'{print $1}\' f.txt"}}');
assert.equal(r.ok, true, 'llaves dentro de string no rompen bash valido');
assert.equal(r.tool, 'bash');

r = validarJson('{"id":"tool-a","tool":"read","args":{"path":"/a"}}');
assert.equal(r.ok, true, 'una tool standalone con id valido debe parsearse');
assert.equal(r.id, 'tool-a');

// Comillas escapadas dentro del comando siguen siendo JSON válido. Este es el
// patrón del bash/Python mostrado por Gemini: no debe confundirse con string
// abierto sólo porque el shell contiene comillas dobles.
r = validarJson(JSON.stringify({
  tool: 'bash',
  args: { command: 'cd "C:/repo/aurora" && python -c "print(1)"' },
}));
assert.equal(r.ok, true, 'bash con comillas escapadas debe parsearse');
assert.equal(r.tool, 'bash');

// La misma estructura con comillas sin escapar sí es JSON inválido y no debe
// auto-repararse: bash puede modificar archivos o ejecutar comandos.
r = validarJson('{"tool":"bash","args":{"command":"cd "C:/repo/aurora" && python -c "print(1)""}}');
assert.equal(r.ok, false, 'bash con JSON malformado debe rechazarse');
assert.match(r.error, /invalid tool JSON|incomplete tool JSON/);

// --- el envelope explícito legacy sigue siendo compatible ---
const reemitido = validarJson(JSON.stringify({
  tool: 'aurora_tool_fix_json',
  args: { call: { tool: 'edit', args: { path: '/x.sp', edits: [{ oldText: 'a', newText: 'b' }] } } },
}));
assert.equal(reemitido.ok, true, `el envelope reparado debe volver a validar: ${reemitido.error}`);
assert.equal(reemitido.tool, 'edit');
assert.equal(reemitido.fixJson, true);
assert.equal(reemitido.args.path, '/x.sp');
const recursivo = validarJson(JSON.stringify({
  tool: 'aurora_tool_fix_json', args: { json: JSON.stringify({
    tool: 'aurora_tool_fix_json', args: { json: '{}' },
  }) },
}));
assert.equal(recursivo.ok, false, 'el reparador no puede envolverse a sí mismo');
assert.match(recursivo.error, /cannot wrap itself/);
const stringAbierto = validarJson('{"tool":"edit","args":{"path":"/x","edits":"[{");');
assert.equal(stringAbierto.repairable, false, 'una cadena abierta no admite reparación automática');

// --- tolerancia segura para variantes frecuentes del LLM ---
r = validarJson('{"tool":"read","arguments":{"path":"/a"}}');
assert.equal(r.ok, true, `el alias arguments debe normalizarse: ${r.error}`);
assert.equal(r.args.path, '/a');
r = validarJson('{"tool":"read","args":{"path":"/a"},"arguments":{"path":"/b"}}');
assert.equal(r.ok, false, 'args y arguments simultáneos son ambiguos');
assert.match(r.error, /both "args" and "arguments"/);
r = validarJson('{"tool":"read","args":{"path":"/a",},}');
assert.equal(r.ok, true, `las comas finales deben repararse: ${r.error}`);
assert.equal(r.reparado, 'trailing_commas');
assert.equal(r.code, undefined, 'un JSON reparado no debe marcarse como error');
r = validarJson('{"tool":"bash","args":{"command":"printf \\",\\""},}');
assert.equal(r.ok, true, 'una coma dentro del string no debe eliminarse');
r = validarJson('{"tool":"read","args":{"path":"/a"');
assert.equal(r.ok, true);
assert.equal(r.code, 'tool_json_autoclosed');
const fixBoth = validarJson(JSON.stringify({
  tool: 'aurora_tool_fix_json',
  args: { call: { tool: 'read', args: { path: '/a' } }, json: '{"tool":"read"}' },
}));
assert.equal(fixBoth.ok, false, 'call y json simultáneos deben rechazarse');
assert.equal(fixBoth.code, 'tool_fix_invalid');
const fixAlias = validarJson(JSON.stringify({
  tool: 'aurora_tool_fix_json',
  args: { call: { tool: 'read', arguments: { path: '/alias' } } },
}));
assert.equal(fixAlias.ok, true, `el alias dentro del envelope debe normalizarse: ${fixAlias.error}`);
assert.equal(fixAlias.args.path, '/alias');
const batchAlias = validarJson([
  { id: 'a', tool: 'read', arguments: { path: '/a' } },
  { id: 'b', tool: 'grep', arguments: { pattern: 'x', path: '/b' } },
].map(item => JSON.stringify(item)).join('\n'));
assert.equal(batchAlias.ok, true, `arguments debe ser válido en varias tools: ${batchAlias.error}`);
assert.equal(batchAlias.tools[0].args.path, '/a');
assert.equal(batchAlias.tools[1].args.pattern, 'x');

// El sobre viejo ya no existe: se rechazan enseñando el formato nuevo.
for (const viejo of [
  '{"mode":"parallel","tools":[{"tool":"read","args":{"path":"/a"}},{"tool":"read","args":{"path":"/b"}}]}',
  '{"mode":"sequence","tools":[]}',
]) {
  const rechazado = validarJson(viejo);
  assert.equal(rechazado.ok, false, 'el sobre viejo no debe ejecutarse');
  assert.match(rechazado.error, /no longer exist/);
}

console.log('AUTOCIERRE_OK');

// --- el caso REAL que fallaba: el modelo cierra el bloque ```json ---
// colaSinCerrar toma hasta el final del TEXTO, asi que arrastraba el ``` de
// cierre. Pegarle los cierres a eso daba basura que no parsea, y la reparacion
// no funcionaba NUNCA en un mensaje real: solo con el JSON pelado.
{
  const f = '```';
  const conFence = (json, cola = '') =>
    'Voy a mirar el archivo.\n\n' + f + 'json\n' + json + '\n' + f + cola;

  // lectura: se repara aunque venga con fence y prosa despues
  let r = validar(conFence('{"tool":"read","args":{"path":"/x.md","limit":50}'));
  assert.equal(r.ok, true, `con fence debia repararse: ${r.error}`);
  assert.equal(r.tool, 'read');
  assert.equal(r.args.limit, 50, 'los args deben salir intactos');
  assert.equal(r.reparado, '}');

  r = validar(conFence('{"tool":"grep","args":{"pattern":"x","path":"/a"}', '\nDespues sigo con lo otro.'));
  assert.equal(r.ok, true, `con prosa detras debia repararse: ${r.error}`);
  assert.equal(r.args.pattern, 'x');

  // Bash también se repara cuando el comando está completo y sólo falta la
  // llave exterior. El valor exacto del comando no cambia.
  const bash = '{"tool":"bash","args":{"command":"tail -n 120 \\"/x.md\\""}';
  for (const cola of ['', '\nDespues sigo.']) {
    r = validar(conFence(bash, cola));
    assert.equal(r.ok, true, `bash estructural debe repararse (cola=${JSON.stringify(cola)}): ${r.error}`);
    assert.equal(r.args.command, 'tail -n 120 "/x.md"');
    assert.equal(r.reparado, '}');
  }
}

console.log('AUTOCIERRE_CON_FENCE_OK');
