import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const cycle = fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/ciclo/ciclo.js', 'utf8',
);
const chatgpt = fs.readFileSync(
  'extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8',
);
const reinjector = fs.readFileSync(
  'extensions/aihub/background/relay-reinjector.js', 'utf8',
);
const parser = fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8',
);
const fnStart = background.indexOf('function _vigiliaJsonRepairedNotice');
const fnEnd = background.indexOf('function _vigiliaUnwrapFixJson', fnStart);
assert.ok(fnStart >= 0 && fnEnd > fnStart, 'background debe construir el aviso de reparación');

const context = vm.createContext({ globalThis: null });
context.globalThis = context;
vm.runInContext(
  `${background.slice(fnStart, fnEnd)}\n`
    + 'globalThis.makeNotice = _vigiliaJsonRepairedNotice;',
  context,
);
const notice = context.makeNotice({ reparado: '}}}' });
assert.match(notice, /^\[tool-request FIXED\]/);
assert.match(notice, /original payload unchanged/,
  'la IA debe saber que Vesper no inventó argumentos');

const batchKept = context.makeNotice({
  reparado: 'batch_kept:ignored_2_loose', repairKind: 'batch_kept_amongst_loose',
  mode: 'parallel', tools: [1, 2],
});
assert.match(batchKept, /^\[tool-request FIXED\]/);
assert.match(batchKept, /ran the batch/, 'la IA debe saber que el multi_tool sí se ejecutó');
assert.match(batchKept, /ignored the\s+loose blocks/, 'y que los bloques sueltos se ignoraron');

const unlabeled = context.makeNotice({
  reparado: 'unlabeled_fence', repairKind: 'unlabeled_fence',
});
assert.match(unlabeled, /^\[🟠 Vesper extension message: WARNING\]/);
assert.match(unlabeled, /rescued and ran it/,
  'la IA debe saber que Vesper ejecutó la tool rescatada');
assert.match(unlabeled, /```json block/,
  'la IA debe recibir el formato correcto para el siguiente turno');
const bare = context.makeNotice({ reparado: 'bare_json', repairKind: 'bare_json' });
assert.match(bare, /^\[🟠 Vesper extension message: WARNING\]/);
assert.match(bare, /bare JSON/);
assert.match(bare, /```json block/);
const fakeThinking = context.makeNotice({ fakeThinkingRescued: true });
assert.match(fakeThinking, /^\[🟠 Vesper extension message: WARNING\]/);
assert.match(fakeThinking, /transient thinking/,
  'debe explicar que ChatGPT ocultó la respuesta real en un thinking transitorio');
assert.match(fakeThinking, /rescued, validated, and processed it/,
  'debe confirmar que el trabajo rescatado sí fue procesado');
assert.match(fakeThinking, /VISIBLE assistant message/,
  'debe enseñar al modelo a escribir la siguiente tool de forma visible');
const fakeBare = context.makeNotice({
  fakeThinkingRescued: true, reparado: 'bare_json', repairKind: 'bare_json',
});
assert.match(fakeBare, /transient thinking[\s\S]*bare JSON/,
  'los avisos de falso thinking y formato reparado deben convivir');

const parserContext = vm.createContext({ globalThis: null });
parserContext.globalThis = parserContext;
vm.runInContext(parser, parserContext);
const marker = '\u2063[VESPER_INTERNAL_FAKE_THINKING_RESCUE_V1]\u2063';
const rescued = parserContext.__vigiliaValidar.validar(
  `${marker}\n\`\`\`json\n{"tool":"read","args":{"path":"demo.js"}}\n\`\`\``,
);
assert.equal(rescued.ok, true, 'la tool rescatada debe seguir siendo ejecutable');
assert.equal(rescued.tool, 'read');
assert.equal(rescued.fakeThinkingRescued, true,
  'el parser debe conservar la procedencia del falso thinking');
assert.doesNotMatch(rescued.bruto, /VESPER_INTERNAL_FAKE_THINKING/,
  'la sentinela interna nunca debe contaminar el JSON ejecutado');
const normal = parserContext.__vigiliaValidar.validar(
  '\`\`\`json\n{"tool":"read","args":{"path":"normal.js"}}\n\`\`\`',
);
assert.equal(normal.ok, true);
assert.equal(normal.fakeThinkingRescued, undefined,
  'una respuesta visible normal no debe recibir la advertencia');
assert.match(cycle, /repairKind === 'unlabeled_fence'/,
  'el ciclo DOM debe reconocer el rescate del fence sin etiqueta');
assert.match(cycle, /🟠 Vesper extension message: WARNING/,
  'el ciclo DOM debe adjuntar la advertencia naranja al resultado');
assert.match(cycle, /repairKind === 'bare_json'/,
  'el ciclo DOM debe distinguir el JSON desnudo del fence sin etiqueta');
assert.match(cycle, /hallazgo\.fakeThinkingRescued/,
  'el ciclo DOM heredado también debe adjuntar el aviso de falso thinking');
assert.match(chatgpt, /String\(texto \|\| ''\)\.trim\(\) === unicos\[0\]\.trim\(\)/,
  'ChatGPT no debe disfrazar una tool desnuda como si el modelo hubiera escrito un fence json');
assert.match(chatgpt, /id: 'chatgpt', version: 16/);
assert.match(reinjector, /const VIGILIA_PARSER_VERSION = 6;/,
  'el reinjector debe actualizar en caliente tabs que conservan el parser anterior');
assert.match(reinjector, /const VIGILIA_RUNTIME_VERSION = 4;/,
  'el reinjector debe reiniciar el ciclo para activar el nuevo feedback');
assert.match(reinjector, /content-scripts\/vigilia\/ciclo\/ciclo\.js/,
  'la actualización caliente debe reemplazar la fábrica del ciclo antes de reiniciarlo');

assert.match(background, /repairNotice:\s*_vigiliaJsonRepairedNotice\(ejecutable\)/,
  'el ciclo CDP automático debe conservar el aviso');
assert.match(background, /repairNotice:\s*_vigiliaJsonRepairedNotice\(hallazgo\)/,
  'el reproceso manual debe conservar el aviso');
assert.match(background, /result = \{ \.\.\.result, feedback: String\(msg\.repairNotice\) \+ String\(result\.feedback\) \}/,
  'el aviso debe viajar junto al resultado sin crear un turno previo');

console.log('VIGILIA_CDP_REPAIR_NOTICE_OK');
