// Saltos de línea crudos (LF/CR/CRLF) dentro de un string de un bloque json.
// JSON estricto los rechaza; Aurora los repara a \n porque el valor resultante
// es idéntico —a diferencia de las comillas, que sí cambian el contenido y por
// eso NO se reparan (ver test-validar-json-contenido.mjs).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { globalThis: null, console };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(readFileSync('extensions/aihub/content-scripts/vigilia/dom/lector/validar.js', 'utf8'), ctx);
const { validar } = ctx.__vigiliaValidar;
const fence = raw => '```json\n' + raw + '\n```';

// LF crudo dentro de un string: se repara y el valor conserva el salto.
const lf = validar(fence('{"tool":"bash","args":{"command":"linea1\nlinea2"}}'));
assert.equal(lf.ok, true, `LF crudo debia repararse: ${lf.error}`);
assert.equal(lf.tool, 'bash');
assert.equal(lf.reparado, 'literal_control_chars');
assert.equal(lf.args.command, 'linea1\nlinea2');

// CRLF crudo: se normaliza a un único \n (mismo valor lógico).
const crlf = validar(fence('{"tool":"bash","args":{"command":"a\r\nb"}}'));
assert.equal(crlf.ok, true, `CRLF crudo debia repararse: ${crlf.error}`);
assert.equal(crlf.args.command, 'a\nb');

// Varias líneas + comillas ya escapadas correctamente, como en un python -c.
const multi = validar(fence('{"tool":"bash","args":{"command":"python3 -c \'\ncode = open(path).read()\ncode = code.replace(old, new)\nopen(path, \\\"w\\\").write(code)\n\'"}}'));
assert.equal(multi.ok, true, `multilinea debia repararse: ${multi.error}`);
assert.equal(multi.reparado, 'literal_control_chars');
assert.match(multi.args.command, /code = open\(path\)\.read\(\)\ncode = code\.replace/);

// Fuera de un string el salto es whitespace válido: sigue funcionando.
const pretty = validar(fence('{\n  "tool": "read",\n  "args": {\n    "path": "/a"\n  }\n}'));
assert.equal(pretty.ok, true, `JSON pretty-printed debe pasar: ${pretty.error}`);
assert.equal(pretty.reparado, undefined, 'no se marca reparacion si no hizo falta');

// String ya bien escapado: no se toca ni se marca.
const escaped = validar(fence('{"tool":"bash","args":{"command":"a\\nb"}}'));
assert.equal(escaped.ok, true);
assert.equal(escaped.reparado, undefined);
assert.equal(escaped.args.command, 'a\nb');

// Combinado: saltos crudos + coma final.
const combo = validar(fence('{"tool":"bash","args":{"command":"a\nb",}}'));
assert.equal(combo.ok, true, `saltos+coma debia repararse: ${combo.error}`);
assert.equal(combo.args.command, 'a\nb');
assert.match(combo.reparado, /literal_control_chars/);
assert.match(combo.reparado, /trailing_commas/);

// Un comando mutante con saltos crudos conserva EXACTAMENTE el texto: la
// reparación no inventa ni recorta nada.
const exacto = validar(fence('{"tool":"write","args":{"path":"/x.cu","content":"if (dz < 0.0f) {\n    v.velActual = fminf(v.velActual, x - 2.0f);\n}"}}'));
assert.equal(exacto.ok, true, `write multilinea debia repararse: ${exacto.error}`);
assert.equal(exacto.args.content, 'if (dz < 0.0f) {\n    v.velActual = fminf(v.velActual, x - 2.0f);\n}');

// TAB crudo (0x09): mismo problema que el salto, se repara a \t.
const tab = validar(fence('{"tool":"bash","args":{"command":"col1\tcol2"}}'));
assert.equal(tab.ok, true, `TAB crudo debia repararse: ${tab.error}`);
assert.equal(tab.args.command, 'col1\tcol2');
assert.equal(tab.reparado, 'literal_control_chars');

// Backspace (0x08) y form feed (0x0c): escapes estándar.
const bs = validar(fence('{"tool":"bash","args":{"command":"a\bb"}}'));
assert.equal(bs.ok, true, `backspace debia repararse: ${bs.error}`);
assert.equal(bs.args.command, 'a\bb');

// Control sin forma corta (0x01): se usa \u0001.
const ctrl = validar(fence('{"tool":"bash","args":{"command":"a\u0001b"}}'));
assert.equal(ctrl.ok, true, `control 0x01 debia repararse: ${ctrl.error}`);
assert.equal(ctrl.args.command, 'a\u0001b');

// La comilla doble sin escapar SIGUE siendo error (es contenido, no estructura).
const comilla = validar(fence('{"tool":"bash","args":{"command":"grep -n "foo" x.js"}}'));
assert.equal(comilla.ok, false);
assert.equal(comilla.code, 'tool_json_invalid');

console.log('VALIDAR_MULTILINEA_OK');
