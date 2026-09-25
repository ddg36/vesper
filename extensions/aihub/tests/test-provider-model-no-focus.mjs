import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = name => fs.readFileSync(
  `extensions/aihub/content-scripts/relay/providers/${name}`, 'utf8',
);

const gemini = read('relay-gemini.js');
assert.match(gemini, /quill\.setText\(value, 'user'\)/,
  'Gemini debe escribir en el modelo Quill');
assert.doesNotMatch(gemini, /quill\.setSelection/,
  'Gemini no debe mover la selección de Quill');

const chatgpt = read('relay-chatgpt.js');
const chatgptCapture = read('relay-chatgpt-capture.js');
assert.match(chatgpt, /globalThis\.__pmView/,
  'ChatGPT debe reutilizar el EditorView capturado');
assert.match(chatgpt, /view\.dispatch\(tr\)/,
  'ChatGPT debe despachar una transacción ProseMirror');
assert.match(chatgptCapture, /window\.__vesperPmCaptured\s*=\s*captured/,
  'ChatGPT debe preparar la captura antes de construir ProseMirror');
assert.match(chatgptCapture, /captured\.length > MAX\)\s*captured\.shift\(\)/,
  'la captura debe ser un ring buffer acotado (no un array sin tope que filtra nodos)');
assert.match(chatgptCapture, /window\.MutationObserver = Original/,
  'al capturar __pmView se debe restaurar el MutationObserver nativo');

const deepseek = read('relay-deepseek.js');
assert.match(deepseek, /setter\.call\(input, value\)/,
  'DeepSeek debe usar el setter nativo del textarea');
assert.doesNotMatch(deepseek, /new KeyboardEvent\(/,
  'DeepSeek no debe simular pulsaciones para reconciliar el textarea');

for (const [provider, source] of Object.entries({ gemini, chatgpt, deepseek })) {
  assert.match(source, /__vesperPreserveFocus/,
    `${provider} debe respetar el contrato de no tomar foco`);
}

console.log('OK — Gemini, ChatGPT y DeepSeek escriben mediante su modelo sin mover foco');
