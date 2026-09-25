// El resultado de una tool vuelve por el chat como mensaje de usuario. Si el
// parser deja de reconocer la cabecera del router, ese turno se vuelve a
// pintar como si lo hubiera escrito la persona — que es justo el bug.
import assert from 'node:assert';
import { detectarToolResultado, detectarToolDraft } from '../../../ui/components/shared/cloud-tool-visual.js';

const CONT = '[Vesper Extension message: continue the original task. Read the tool result above.]';
const arma = (cab, cuerpo) => `[tool:${cab}]\n${cuerpo}\n\n${CONT}`;

// 1. resultado exitoso
const ok = detectarToolResultado(arma('read OK · 12ms', 'hola mundo'));
assert.equal(ok.tool, 'read');
assert.equal(ok.status, 'success');
assert.equal(ok.output, 'hola mundo');
assert.equal(ok.summary, 'OK · 12ms');
assert.ok(!ok.output.includes('[Vesper'), 'la continuacion no va en la tarjeta');

// 2. error
const err = detectarToolResultado(arma('bash ERROR · 1.2s · exit 1', 'command not found'));
assert.equal(err.status, 'error');
assert.equal(err.tool, 'bash');

// 3. con el aviso de JSON auto-reparado delante
const fix = detectarToolResultado(
  '[tool-request FIXED] Your JSON never closed: "}" was missing at the end.\n\n'
  + arma('grep OK · 30ms', '3 matches'));
assert.equal(fix.tool, 'grep');
assert.equal(fix.output, '3 matches');
assert.ok(fix.summary.includes('JSON auto-cerrado'), fix.summary);

// 4. un mensaje real del usuario no se disfraza de tool
assert.equal(detectarToolResultado('hola, leeme el archivo'), null);
assert.equal(detectarToolResultado('mira esto: [tool:read OK] al medio'), null);

// 5. salida que contiene "[Vesper" no se corta antes de tiempo
const conTexto = detectarToolResultado(arma('read OK · 5ms', 'linea\n[Vesper] en el archivo\nfin'));
assert.equal(conTexto.output, 'linea\n[Vesper] en el archivo\nfin');

// 6. multi_tool batch: draft y resultado se reconocen como tarjeta única
const batchTxt = 'Voy a probar multi_tool.\n\n```json\n{"mode":"parallel","tools":[{"id":"uno","tool":"bash","args":{"command":"echo a"}},{"id":"dos","tool":"bash","args":{"command":"echo b"}}]}\n```';
const bd = detectarToolDraft(batchTxt);
assert.equal(bd.tool, 'multi_tool');
assert.equal(bd.status, 'ready');
assert.ok(bd.summary.includes('parallel') && bd.summary.includes('2 tools'), bd.summary);

const br = detectarToolResultado(
  '[multi_tool parallel · 2 tools]\n--- uno · bash ---\n[tool:bash OK · 10 ms]\na\n\n--- dos · bash ---\n[tool:bash OK · 10 ms]\nb\n\n' + CONT);
assert.equal(br.tool, 'multi_tool');
assert.equal(br.status, 'success');
assert.ok(br.output.includes('--- uno · bash ---') && br.output.includes('--- dos · bash ---'), br.output);
assert.ok(!br.output.includes('[Vesper'), 'la continuacion no va en la tarjeta batch');

const brErr = detectarToolResultado('[multi_tool sequential · 3 tools · partial errors]\n--- x · bash ---\nfallo\n\n' + CONT);
assert.equal(brErr.status, 'error');

// 7. Vesper rechaza el JSON y pide reemitir — tool sola y batch
const rej1 = detectarToolResultado('[tool-request ERROR · tool_json_invalid]\ninvalid tool JSON\n\n[Vesper tool fix json]\nRe-emit...');
assert.equal(rej1.tool, 'tool_request');
assert.equal(rej1.status, 'error');
assert.ok(rej1.summary.includes('rechazada'), rej1.summary);
assert.equal(rej1.output, 'invalid tool JSON', 'las instrucciones a la IA no van en la tarjeta');

const rej2 = detectarToolResultado('[tool-request ERROR · tool_json_incomplete]\nbatch not closed\n\n[Vesper tool batch fix]\nReconstruct...');
assert.equal(rej2.tool, 'tool_request');
assert.equal(rej2.output, 'batch not closed');

// 8. reparación exitosa: la etiqueta refleja el modo (delimitador vs multi_tool)
const fix1 = detectarToolResultado('[tool-request FIXED] Your JSON structure was incomplete. Vesper inserted only the missing closing delimiter(s) "}" after confirming. Emit complete JSON next time.\n\n' + arma('bash OK · 5ms', 'hola') );
assert.ok(fix1.summary.includes('JSON auto-cerrado'), fix1.summary);
const fix2 = detectarToolResultado('[tool-request FIXED] Multiple standalone tool requests were detected. Vesper merged them into a single multi_tool batch (sequence) and ran all 3 of them. Emit multi_tool directly next time.\n\n[multi_tool sequence · 3 tools]\n--- a · bash ---\n[tool:bash OK · 1ms]\nx\n\n' + CONT);
assert.equal(fix2.tool, 'multi_tool');
assert.ok(fix2.summary.includes('fusionado en multi_tool'), fix2.summary);

console.log('ok - resultado de tool se reconoce y se pinta como tarjeta');
