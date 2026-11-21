// El resultado de una tool vuelve por el chat como mensaje de usuario. Si el
// parser deja de reconocer la cabecera del router, ese turno se vuelve a
// pintar como si lo hubiera escrito la persona — que es justo el bug.
import assert from 'node:assert';
import { detectarToolResultado, detectarToolDraft } from '../../../ui/components/shared/cloud-tool-visual.js';

const CONT = '[Aurora Extension message: continue the original task. Read the tool result above.]';
const arma = (cab, cuerpo) => `[tool:${cab}]\n${cuerpo}\n\n${CONT}`;

// 1. resultado exitoso
const ok = detectarToolResultado(arma('read OK · 12ms', 'hola mundo'));
assert.equal(ok.tool, 'read');
assert.equal(ok.status, 'success');
assert.equal(ok.output, 'hola mundo');
assert.equal(ok.summary, 'OK · 12ms');
assert.ok(!ok.output.includes('[Aurora'), 'la continuacion no va en la tarjeta');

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

// 5. salida que contiene "[Aurora" no se corta antes de tiempo
const conTexto = detectarToolResultado(arma('read OK · 5ms', 'linea\n[Aurora] en el archivo\nfin'));
assert.equal(conTexto.output, 'linea\n[Aurora] en el archivo\nfin');

// 6. varias tools en un mensaje: el resultado es una tarjeta única
const br = detectarToolResultado(
  '[tools · 2]\n--- uno · bash ---\n[tool:bash OK · 10 ms]\na\n\n--- dos · bash ---\n[tool:bash OK · 10 ms]\nb\n\n' + CONT);
assert.equal(br.tool, 'tools');
assert.equal(br.status, 'success');
assert.equal(br.summary, '2 tools');
assert.ok(br.output.includes('--- uno · bash ---') && br.output.includes('--- dos · bash ---'), br.output);
assert.ok(!br.output.includes('[Aurora'), 'la continuacion no va en la tarjeta');

const brErr = detectarToolResultado('[tools · 3 · partial errors]\n--- x · bash ---\nfallo\n\n--- #3 · not run ---\n[tool-request ERROR]\nroto\n\n' + CONT);
assert.equal(brErr.status, 'error');
assert.ok(brErr.output.includes('--- #3 · not run ---'), 'la tool que no corrió se ve en la tarjeta');

// 7. Aurora rechaza el JSON y pide reemitir
const rej1 = detectarToolResultado('[tool-request ERROR · tool_json_invalid]\ninvalid tool JSON\n\n[Aurora tool fix json]\nRe-emit...');
assert.equal(rej1.tool, 'tool_request');
assert.equal(rej1.status, 'error');
assert.ok(rej1.summary.includes('rechazada'), rej1.summary);
assert.equal(rej1.output, 'invalid tool JSON', 'las instrucciones a la IA no van en la tarjeta');

// 8. reparación exitosa: la etiqueta refleja que se cerraron delimitadores
const fix1 = detectarToolResultado('[tool-request FIXED] Your JSON structure was incomplete. Aurora inserted only the missing closing delimiter(s) "}" after confirming. Emit complete JSON next time.\n\n' + arma('bash OK · 5ms', 'hola') );
assert.ok(fix1.summary.includes('JSON auto-cerrado'), fix1.summary);

console.log('ok - resultado de tool se reconoce y se pinta como tarjeta');
