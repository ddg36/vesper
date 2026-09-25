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
const { BATCH_MAX } = ctx.VIGILIA_LIMITES;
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
  assert.equal(r.batch, undefined);
}

// Los proveedores como Kimi renderizan el JSON bonito en varias líneas.
// El contrato es estructural: jamás debe depender de que sea single-line.
{
  const r = validar(`Texto opcional antes del bloque.

\`\`\`json
{
  "tool": "vesper_help",
  "args": {}
}
\`\`\``);
  assert.equal(r.ok, true);
  assert.equal(r.tool, 'vesper_help');
  assert.deepEqual(Object.keys(r.args), []);
}

// Batch paralelo: Vigilia lo normaliza como UNA operación multi_tool.
{
  const r = validarJson(JSON.stringify({
    mode: 'parallel',
    tools: [
      { id: 'a', tool: 'bash', args: { command: 'sleep 1; echo a' } },
      { id: 'b', tool: 'grep', args: { path: '.', pattern: 'hola' } },
    ],
  }));
  assert.equal(r.ok, true);
  assert.equal(r.tool, 'multi_tool');
  assert.equal(r.batch, true);
  assert.equal(r.mode, 'parallel');
  assert.deepEqual(Array.from(r.tools, x => x.id), ['a', 'b']);
  assert.equal(r.args.tools[0].tool, 'bash');
}

// Compatibilidad con proveedores que llaman `children` a los hijos del batch:
// se normaliza internamente a `tools` sin cambiar el contrato del ejecutor.
{
  const r = validarJson(JSON.stringify({
    tool: 'multi_tool',
    args: {
      mode: 'parallel',
      children: [
        { tool: 'read', args: { path: 'a.txt' } },
        { tool: 'read', args: { path: 'b.txt' } },
      ],
    },
  }));
  assert.equal(r.ok, true, `children debe normalizarse: ${r.error}`);
  assert.equal(r.tool, 'multi_tool');
  assert.deepEqual([...r.args.tools.map(x => x.tool)], ['read', 'read']);
}

// IDs son opcionales para la AI: Vesper genera nombres estables por posición.
{
  const r = validarJson(JSON.stringify({
    mode: 'sequence',
    tools: [
      { tool: 'read', args: { path: 'a.txt' } },
      { tool: 'read', args: { path: 'b.txt' } },
    ],
  }));
  assert.equal(r.ok, true);
  assert.equal(r.mode, 'sequence');
  assert.deepEqual(Array.from(r.tools, x => x.id), ['tool-1', 'tool-2']);
}

// Límites: mínimo 2, máximo BATCH_MAX (controlador en vigilia/limites.js).
for (const tools of [
  [{ tool: 'bash', args: {} }],
  Array.from({ length: BATCH_MAX + 1 }, (_, i) => ({ id: `t${i}`, tool: 'bash', args: {} })),
]) {
  const r = validarJson(JSON.stringify({ mode: 'parallel', tools }));
  assert.equal(r.ok, false);
  assert.match(r.error, /must contain (?:at least 2|at most \d+) tools/);
}

// Nada de IDs duplicados: son parte de la identidad visible del resultado.
{
  const r = validarJson(JSON.stringify({
    mode: 'parallel',
    tools: [
      { id: 'same', tool: 'bash', args: {} },
      { id: 'same', tool: 'read', args: {} },
    ],
  }));
  assert.equal(r.ok, false);
  assert.match(r.error, /duplicate batch tool id/);
}

// Los IDs hijos se incorporan al requestId: no aceptamos separadores arbitrarios.
{
  const r = validarJson(JSON.stringify({
    mode: 'parallel',
    tools: [
      { id: 'bad:id', tool: 'bash', args: {} },
      { id: 'good', tool: 'read', args: {} },
    ],
  }));
  assert.equal(r.ok, false);
  assert.match(r.error, /letters, numbers/);
}

// v1 no permite recursión de batches.
{
  const r = validarJson(JSON.stringify({
    mode: 'parallel',
    tools: [
      { id: 'nested', tool: 'multi_tool', args: {} },
      { id: 'good', tool: 'read', args: {} },
    ],
  }));
  assert.equal(r.ok, false);
  assert.match(r.error, /cannot be multi_tool/);
}

// El modo debe ser explícito; no adivinamos paralelismo.
{
  const r = validarJson(JSON.stringify({
    tools: [
      { tool: 'bash', args: {} },
      { tool: 'read', args: {} },
    ],
  }));
  assert.equal(r.ok, false);
  assert.match(r.error, /mode/);
}

// Un objeto con forma de batch incompleto debe producir error visible, no silencio.
// El error además dice QUÉ falta: decir sólo "no cierra" hacía que el modelo
// reemitiera el mismo JSON roto en bucle.
{
  const r = validarJson('{"mode":"parallel","tools":[');
  assert.equal(r.ok, false);
  assert.match(r.error, /never closes/);
  assert.match(r.error, /missing 1 "\]" and 1 "\}"/);
}

// DeepSeek suele usar el contrato de OpenAI (`arguments`) por reflejo. Vesper
// lo normaliza porque el alias no cambia el payload ni introduce ambigüedad.
{
  const r = validarJson('{"tool":"bash","arguments":{"command":"pwd"}}');
  assert.equal(r.ok, true, `arguments debe normalizarse: ${r.error}`);
  assert.equal(r.args.command, 'pwd');
}

// Dos objetos independientes, antes se rechazaban; ahora Vesper los fusiona
// en un multi_tool. Como hay una mutación (edit), el modo debe ser sequence,
// nunca parallel.
{
  const r = validarJson([
    '{"tool":"read","args":{"path":"a.js"}}',
    '{"tool":"edit","args":{"path":"a.js","edits":[]}}',
  ].join('\n'));
  assert.equal(r.ok, true, `read+edit sueltos deben fusionarse: ${JSON.stringify(r)}`);
  assert.equal(r.tool, 'multi_tool');
  assert.equal(r.mode, 'sequence', 'una mutación debe forzar sequence');
  assert.deepEqual([...r.tools.map(t => t.tool)], ['read', 'edit']);
  assert.equal(r.repairKind, 'standalone_merge');
  assert.match(r.reparado, /^standalone_tools_merged:2/);

  // El sobre fusionado tiene que ser algo que el propio validador acepte:
  // construir un JSON inválido mandaría al modelo a un callejón sin salida.
  const copiado = validarJson(JSON.stringify({ mode: r.mode, tools: r.tools }));
  assert.equal(copiado.ok, true, `el sobre fusionado debe validar: ${copiado.error}`);
  assert.equal(copiado.tool, 'multi_tool');
  assert.equal(copiado.mode, 'sequence');
}

// ChatGPT suele emitir cada llamada en su propio cerco JSON, con prosa entre
// ellas. Las tres deben conservar el orden y, al ser sólo lecturas, pueden
// ejecutarse bajo un único multi_tool paralelo.
{
  const r = validar(`Ese read devolvió el relay. Vamos a aislarlo.

\`\`\`json
{"tool":"read","args":{"path":"extensions/aihub/content-scripts/vigilia/arranque.js","offset":550,"limit":35}}
\`\`\`
\`\`\`json
{"tool":"grep","args":{"pattern":"steering|requestSteering|attachSteering|encol","path":"extensions/aihub/content-scripts/vigilia/arranque.js"}}
\`\`\`
\`\`\`json
{"tool":"grep","args":{"pattern":"VESPER_VIGILIA_STEERING","path":"extensions/aihub/content-scripts/vigilia"}}
\`\`\``);
  assert.equal(r.ok, true, `tres cercos separados deben fusionarse: ${JSON.stringify(r)}`);
  assert.equal(r.tool, 'multi_tool');
  assert.equal(r.mode, 'parallel');
  assert.deepEqual([...r.tools.map(t => t.id)], ['read', 'grep', 'grep-2']);
  assert.deepEqual([...r.tools.map(t => t.tool)], ['read', 'grep', 'grep']);
  assert.equal(r.tools[0].args.offset, 550);
  assert.equal(r.repairKind, 'standalone_merge');
}

// Algunos proveedores crean el bloque visual pero omiten su info-string
// `json`. Vesper rescata sólo el último fence plano, completo y estricto.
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

console.log('VIGILIA_MULTITOOL_PARSER_OK');
