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

for (const texto of [
  '[tool:aurora_help OK · 5 ms]\nTools available in this chat',
  '[tool:aurora_help ERROR · 5 ms]\nfalló la entrega',
  '[tool-request ERROR]\nincomplete tool JSON',
]) {
  const r = validar(texto);
  assert.equal(r.ok, false, `no debe aceptar recibo: ${texto}`);
  assert.equal(r.error, null, 'un recibo no debe generar reparación');
  assert.equal(r.code, 'tool_result_not_request');
}

const real = validarJson('{"tool":"read","args":{"path":"README.md"}}');
assert.equal(real.ok, true);
assert.equal(real.tool, 'read');

const fenced = validar('Explicación previa.\n```json\n{"tool":"aurora_help","args":{}}\n```');
assert.equal(fenced.ok, true);
assert.equal(fenced.tool, 'aurora_help');
assert.equal(Object.keys(fenced.args).length, 0);

const rawWithProse = validar('Voy a usar esta tool: {"tool":"read","args":{}}');
assert.equal(rawWithProse.ok, false);
assert.equal(rawWithProse.error, null);

const rawWithTail = validar('{"tool":"read","args":{}}\nTexto posterior');
assert.equal(rawWithTail.ok, false);
assert.equal(rawWithTail.error, null);

const unlabeledFence = validar('```javascript\n{"tool":"read","args":{}}\n```');
assert.equal(unlabeledFence.ok, false);
assert.equal(unlabeledFence.error, null);

console.log('TOOL_RESULT_NOT_REQUEST_OK');
