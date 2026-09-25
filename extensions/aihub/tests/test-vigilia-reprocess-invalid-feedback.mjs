import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const steering = fs.readFileSync(
  'extensions/aihub/content-scripts/vigilia/puente/steering-isolated.js',
  'utf8',
);

const start = background.indexOf("if (_vigiliaTipo === 'VIGILIA_REPROCESAR_CDP')");
const end = background.indexOf("if (_vigiliaTipo === 'VIGILIA_EJECUTAR')", start);
assert.ok(start >= 0 && end > start, 'debe existir la rama CDP de reproceso manual');
const replay = background.slice(start, end);

assert.match(replay, /if \(!snapshot\?\.ok \|\| !snapshot\.hallazgo\?\.ok\)/,
  'reprocesar debe reconocer un snapshot inválido');
assert.match(replay, /_vigiliaJsonRepairFeedback\(invalido, snapshot\)/,
  'el error debe convertirse en una instrucción de corrección para la IA');
assert.match(replay, /VesperCdpDeliver\.deliverFeedback\(feedbackTarget\)/,
  'la corrección debe escribirse y enviarse por el relay CDP');
assert.match(replay, /internal:\s*true/,
  'el mensaje de control no debe confundirse con una petición normal del usuario');
assert.match(replay, /requestId = `replay-invalid-\$\{_vigiliaTextFingerprint/,
  'repetir el clic debe reutilizar una identidad estable y no duplicar el mensaje');
assert.match(replay, /repairFeedbackDelivered:\s*forwarded/,
  'la UI debe saber que la corrección llegó al textbox');

assert.match(background, /looksLikeBatch[\s\S]*Your last top-level tool batch is incomplete and was NOT executed/,
  'un lote paralelo incompleto debe recibir instrucciones específicas');
assert.match(background, /preserving mode, tool IDs, tool names, commands, and all arguments/,
  'la reparación no debe permitir que la IA altere el contenido del lote');

const feedbackStart = background.indexOf('function _vigiliaJsonRepairFeedback');
const feedbackEnd = background.indexOf('function _vigiliaUnwrapFixJson', feedbackStart);
const feedbackContext = vm.createContext({ globalThis: null, String, JSON });
feedbackContext.globalThis = feedbackContext;
vm.runInContext(
  `${background.slice(feedbackStart, feedbackEnd)}\n`
    + 'globalThis.makeFeedback = _vigiliaJsonRepairFeedback;',
  feedbackContext,
);
const batchFeedback = feedbackContext.makeFeedback({
  ok: false,
  repairable: false,
  code: 'tool_json_incomplete',
  error: 'missing 1 "]" and 3 "}" at the very end',
}, {
  code: '{"mode":"parallel","tools":[{"id":"one","tool":"bash","args":{"command":"echo one"}}',
});
assert.match(batchFeedback, /Vesper tool batch fix/);
assert.match(batchFeedback, /was NOT executed/);
assert.match(batchFeedback, /\{"mode":"parallel","tools":\[\.\.\.\]\}/);
assert.doesNotMatch(batchFeedback, /<ORIGINAL_TOOL>/,
  'un batch no debe recibir el ejemplo incompatible de una tool individual');

assert.match(steering, /Corrección enviada a la IA/,
  'el HUD sólo debe confirmar que el ciclo continuó hacia la IA');

console.log('VIGILIA_REPROCESS_INVALID_FEEDBACK_OK');
