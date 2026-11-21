// Comilla doble sin escapar / escape inválido dentro de un valor de string:
// Aurora NO lo repara (es contenido, no estructura) pero debe señalar
// exactamente qué corregir, no solo "invalid tool JSON at position N".
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { globalThis: null, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync('extensions/aihub/content-scripts/vigilia/limites.js', 'utf8'), ctx);
vm.runInContext(readFileSync('extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8'), ctx);
const { validar } = ctx.__vigiliaValidar;
const fence = raw => `\`\`\`json\n${raw}\n\`\`\``;

// grep "pattern" sin escapar las comillas -> el string cierra antes de tiempo
const comilla = validar(fence('{"tool":"bash","args":{"command":"grep -n "foo" x.js"}}'));
assert.equal(comilla.ok, false);
assert.equal(comilla.code, 'tool_json_invalid');
assert.match(comilla.error, /unescaped double quote/);
assert.match(comilla.error, /Escape every literal double quote inside the value as \\"/);
assert.match(comilla.error, /single quotes in the shell/);

// \d en una regex escrita dentro del string -> escape que JSON no admite
const escape = validar(fence('{"tool":"grep","args":{"pattern":"\\d+","path":"/x"}}'));
assert.equal(escape.ok, false);
assert.equal(escape.code, 'tool_json_invalid');
assert.match(escape.error, /invalid JSON escape "\\d"/);
assert.match(escape.error, /use \\\\/);

// bien escapado: pasa sin pista
const ok = validar(fence('{"tool":"bash","args":{"command":"grep -n \\"foo|bar\\" x.js"}}'));
assert.equal(ok.ok, true);
assert.equal(ok.tool, 'bash');

// una llave sin cerrar sigue siendo estructura -> NO dispara la pista de contenido
const estructura = validar(fence('{"tool":"read","args":{"path":"/a"}'));
assert.equal(estructura.ok, true, 'cierre estructural se repara solo, sin pista de contenido');

console.log('VALIDAR_JSON_CONTENIDO_OK');
