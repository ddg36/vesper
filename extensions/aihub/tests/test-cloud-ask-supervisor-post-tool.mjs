import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const eventos = [];
let lecturas = 0;
let escrito = false;
let enviado = false;
const toolText = '{"tool":"vesper_help","args":{}}';
const finalText = 'La tool terminó. Esta es la respuesta final posterior a la tool.';

const deliver = async ({ op }) => {
  eventos.push(op);
  if (op === 'despertar') return { ok: true };
  if (op === 'read_raw') return { ok: true, texto: 'respuesta anterior' };
  if (op === 'estado') return { ok: true, composer: true };
  if (op === 'text') { escrito = true; return { ok: true }; }
  if (op === 'composer') return { ok: true, largo: escrito && !enviado ? 18 : 0 };
  if (op === 'submit') { enviado = true; return { ok: true }; }
  if (op === 'tool_snapshot') {
    const current = lecturas <= 2 ? toolText : finalText;
    return {
      ok: true,
      text: current,
      hallazgo: current === toolText ? { ok: true, tool: 'vesper_help' } : { ok: false, error: null },
    };
  }
  if (op === 'read') {
    lecturas += 1;
    if (lecturas === 1) return {
      ok: true, texto: 'respuesta anterior', turnos: 1, usuarios: 1,
      firmas: ['1:old'], generando: false,
    };
    if (lecturas === 2) return {
      ok: true, texto: toolText, turnos: 2, usuarios: 2,
      firmas: ['1:old', '2:tool'], generando: false,
    };
    return {
      ok: true, texto: finalText, turnos: 3, usuarios: 3,
      firmas: ['1:old', '2:tool', '3:final'], generando: false,
    };
  }
  if (op === 'stop') return { ok: true };
  throw new Error(`operación inesperada: ${op}`);
};

const ctx = {
  globalThis: null,
  console,
  VesperCdpDeliver: { deliver },
  setTimeout,
  clearTimeout,
  Date,
  Math,
};
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync(
  'extensions/aihub/background/cloud-ask-supervisor.js',
  'utf8'), ctx);

const result = await ctx.VesperCloudAskSupervisor.run({
  urlFragment: 'chatgpt.com',
  targetUrl: 'https://chatgpt.com/c/test',
  paneId: 'pane-test',
  prompt: 'Tool result: ok',
  timeoutMs: 5000,
  arranqueMs: 3000,
});

assert.equal(result.ok, true, result.reason || 'supervisor falló');
assert.equal(result.text, finalText);
assert.ok(['cdp_completo', 'cdp_instantaneo'].includes(result.reason));
assert.ok(eventos.includes('tool_snapshot'));
assert.ok(lecturas >= 3, 'no cosechó una lectura posterior a la tool');
console.log('CLOUD_ASK_POST_TOOL_OK');
