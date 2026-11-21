import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SOURCE = fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8',
);

const ctx = vm.createContext({
  globalThis: null,
  JSON, Object, Array, String, Number, Boolean, Error, SyntaxError, RegExp, Set,
});
ctx.globalThis = ctx;
vm.runInContext(fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/limites.js', 'utf8'), ctx, { filename: 'limites.js' });
vm.runInContext(SOURCE, ctx, { filename: 'validar.js' });

const validar = ctx.__vigiliaValidar.validar;
const { MAX_TOOLS } = ctx.VIGILIA_LIMITES;
const validarJson = raw => validar('```json\n' + raw + '\n```');

// Un objeto JSON que ocupa todo el turno se rescata, pero queda marcado para
// que el resultado enseñe al modelo a usar el contrato cercado correcto.
{
  const r = validar('{"tool":"read","args":{"path":"README.md"}}');
  assert.equal(r.ok, true);
  assert.equal(r.tool, 'read');
  assert.equal(r.repairKind, 'bare_json');
  assert.equal(r.code, 'tool_bare_json');
  assert.equal(r.bareJson, true);
}

// Nunca se extrae un objeto suelto desde prosa: podría ser documentación o un
// ejemplo y ejecutarlo sería una mutación sorpresiva.
{
  const r = validar('Ejemplo: {"tool":"read","args":{"path":"README.md"}}');
  assert.equal(r.ok, false);
}

// Compatibilidad: una tool tradicional conserva exactamente su contrato.
{
  const r = validarJson('{"tool":"bash","args":{"command":"echo ok"}}');
  assert.equal(r.ok, true);
  assert.equal(r.tool, 'bash');
  assert.equal(r.toolFormat, 'json');
  assert.equal(r.args.command, 'echo ok');
  assert.equal(r.tools, undefined);
}

// Los proveedores como Kimi renderizan el JSON bonito en varias líneas.
// El contrato es estructural: jamás debe depender de que sea single-line.
{
  const r = validar(`Texto opcional antes del bloque.

\`\`\`json
{
  "tool": "aurora_help",
  "args": {}
}
\`\`\``);
  assert.equal(r.ok, true);
  assert.equal(r.tool, 'aurora_help');
  assert.deepEqual(Object.keys(r.args), []);
}

// Varias tools: un objeto por tool, Vigilia las entrega como UNA operación en orden.
{
  const r = validarJson([
    { id: 'a', tool: 'bash', args: { command: 'sleep 1; echo a' } },
    { id: 'b', tool: 'grep', args: { path: '.', pattern: 'hola' } },
  ].map(item => JSON.stringify(item)).join('\n'));
  assert.equal(r.ok, true);
  assert.equal(r.tool, undefined);
  assert.equal(r.mode, undefined);
  assert.deepEqual(Array.from(r.tools, x => x.id), ['a', 'b']);
  assert.equal(r.tools[0].tool, 'bash');
}

// IDs son opcionales para la AI: Aurora genera nombres estables a partir de la tool.
{
  const r = validarJson([
    { tool: 'read', args: { path: 'a.txt' } },
    { tool: 'read', args: { path: 'b.txt' } },
  ].map(item => JSON.stringify(item)).join('\n'));
  assert.equal(r.ok, true);
  assert.deepEqual(Array.from(r.tools, x => x.id), ['read', 'read-2']);
}

// Un id repetido no es un error: la segunda tool recibe otro id y corre igual.
{
  const r = validarJson([
    { id: 'same', tool: 'bash', args: {} },
    { id: 'same', tool: 'read', args: {} },
  ].map(item => JSON.stringify(item)).join('\n'));
  assert.equal(r.ok, true);
  assert.deepEqual(Array.from(r.tools, x => x.id), ['same', 'read']);
}

// Los IDs se incorporan al requestId: no aceptamos separadores arbitrarios.
// Esa tool no corre y se informa; las demás sí.
{
  const r = validarJson([
    { id: 'bad:id', tool: 'bash', args: {} },
    { id: 'good', tool: 'read', args: {} },
  ].map(item => JSON.stringify(item)).join('\n'));
  assert.equal(r.ok, true);
  assert.deepEqual(Array.from(r.tools, x => x.id), ['good']);
  assert.equal(r.rejected[0].n, 1);
  assert.match(r.rejected[0].error, /letters, numbers/);
}

// Tope por mensaje (controlador en vigilia/limites.js): una de más y no corre ninguna.
{
  const lote = n => Array.from({ length: n }, (_, i) => JSON.stringify({ id: `t${i}`, tool: 'bash', args: {} })).join('\n');
  assert.equal(validarJson(lote(MAX_TOOLS)).tools.length, MAX_TOOLS);
  const r = validarJson(lote(MAX_TOOLS + 1));
  assert.equal(r.ok, false);
  assert.match(r.error, /limit is \d+/);
}

// El sobre {mode,tools} ya no existe: error que enseña el formato nuevo.
for (const viejo of [
  JSON.stringify({ mode: 'parallel', tools: [{ tool: 'bash', args: {} }, { tool: 'read', args: {} }] }),
]) {
  const r = validarJson(viejo);
  assert.equal(r.ok, false);
  assert.match(r.error, /no longer exist/);
  assert.match(r.error, /one per line/);
}

// Un objeto con forma de sobre incompleto debe producir error visible, no silencio.
// El error además dice QUÉ falta: decir sólo "no cierra" hacía que el modelo
// reemitiera el mismo JSON roto en bucle.
{
  const r = validarJson('{"mode":"parallel","tools":[');
  assert.equal(r.ok, false);
  assert.match(r.error, /never closes/);
  assert.match(r.error, /missing 1 "\]" and 1 "\}"/);
}

// DeepSeek suele usar el contrato de OpenAI (`arguments`) por reflejo. Aurora
// lo normaliza porque el alias no cambia el payload ni introduce ambigüedad.
{
  const r = validarJson('{"tool":"bash","arguments":{"command":"pwd"}}');
  assert.equal(r.ok, true, `arguments debe normalizarse: ${r.error}`);
  assert.equal(r.args.command, 'pwd');
}

// Dos objetos independientes corren los dos, en el orden escrito (read antes
// que edit), sin etiquetarlos como reparación: es el formato correcto.
{
  const r = validarJson([
    '{"tool":"read","args":{"path":"a.js"}}',
    '{"tool":"edit","args":{"path":"a.js","edits":[]}}',
  ].join('\n'));
  assert.equal(r.ok, true, `read+edit deben correr: ${JSON.stringify(r)}`);
  assert.deepEqual([...r.tools.map(t => t.tool)], ['read', 'edit']);
  assert.equal(r.repairKind, undefined);
  assert.equal(r.reparado, undefined);
}

// ChatGPT suele emitir cada llamada en su propio cerco JSON, con prosa entre
// ellas. Las tres deben conservar el orden.
{
  const r = validar(`Ese read devolvió el relay. Vamos a aislarlo.

\`\`\`json
{"tool":"read","args":{"path":"extensions/aihub/content-scripts/vigilia/arranque.js","offset":550,"limit":35}}
\`\`\`
\`\`\`json
{"tool":"grep","args":{"pattern":"steering|requestSteering|attachSteering|encol","path":"extensions/aihub/content-scripts/vigilia/arranque.js"}}
\`\`\`
\`\`\`json
{"tool":"grep","args":{"pattern":"AURORA_VIGILIA_STEERING","path":"extensions/aihub/content-scripts/vigilia"}}
\`\`\``);
  assert.equal(r.ok, true, `tres cercos separados deben correr: ${JSON.stringify(r)}`);
  assert.equal(r.tool, undefined);
  assert.deepEqual([...r.tools.map(t => t.id)], ['read', 'grep', 'grep-2']);
  assert.deepEqual([...r.tools.map(t => t.tool)], ['read', 'grep', 'grep']);
  assert.equal(r.tools[0].args.offset, 550);
  assert.equal(r.repairKind, undefined);
}

// Algunos proveedores crean el bloque visual pero omiten su info-string
// `json`. Aurora rescata sólo el último fence plano, completo y estricto.
{
  const r = validar(`Voy a leerlo.\n\n\`\`\`\n{"tool":"read","args":{"path":"arranque.js"}}\n\`\`\``);
  assert.equal(r.ok, true, `el fence sin etiqueta debe rescatarse: ${JSON.stringify(r)}`);
  assert.equal(r.tool, 'read');
  assert.equal(r.args.path, 'arranque.js');
  assert.equal(r.code, 'tool_unlabeled_fence');
  assert.equal(r.repairKind, 'unlabeled_fence');
  assert.equal(r.unlabeledFence, true);
}

// El rescate no convierte cualquier bloque de código o ejemplo en una orden.
for (const texto of [
  '```bash\n{"tool":"bash","args":{"command":"pwd"}}\n```',
  '```\n{"tool":"read","args":{}}\n```\nEsto era sólo un ejemplo.',
  '```\ntexto {"tool":"read","args":{}}\n```',
]) {
  const r = validar(texto);
  assert.equal(r.ok, false, `no debe rescatar contenido ambiguo: ${texto}`);
}

// La protección contra JSON informativo también cubre el fence sin etiqueta.
{
  const r = validar('No puedo ejecutar herramientas; esto es sólo un ejemplo.\n\n```\n{"tool":"read","args":{"path":"secret"}}\n```');
  assert.equal(r.ok, false);
  assert.equal(r.code, 'tool_json_quoted');
}

console.log('VIGILIA_TOOLS_PARSER_OK');
