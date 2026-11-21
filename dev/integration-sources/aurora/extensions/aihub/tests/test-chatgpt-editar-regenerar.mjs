// Los patrones se comparan contra los nombres accesibles REALES, medidos por
// CDP sobre chatgpt.com el 2026-08-18. Si un rediseño los cambia, esto no se
// entera solo — pero sí atrapa que alguien afloje un patrón hasta que agarre
// el botón equivocado, que es el error caro: "Cancel" en vez de "Send", o el
// send del composer en vez del del editor.
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(
  'extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8');

const patron = nombre => {
  const m = src.match(new RegExp(`const ${nombre} = (/.*/[a-z]*);`));
  assert.ok(m, `falta ${nombre}`);
  return eval(m[1]);
};

// Medidos en vivo: barra del usuario y del asistente.
const BOTONES_USUARIO = ['Show moreShow less', 'Copy message', 'Share prompt', 'Edit message'];
const BOTONES_ASISTENTE = ['Copy response', 'Share', 'More actions'];
const BOTONES_EDITOR = ['Cancel', 'Send'];
const MENU_MAS_ACCIONES = ['Today, 12:19 PM', 'Branch in new chat', 'Read aloud'];

const EDITAR = patron('PATRON_EDITAR');
const GUARDAR = patron('PATRON_GUARDAR');
const MAS = patron('PATRON_MAS_ACCIONES');
const REGENERAR = patron('PATRON_REGENERAR');

const soloUno = (lista, re) => lista.filter(n => re.test(n));

// Editar: exactamente un botón del turno del usuario, y ninguno de los otros.
assert.deepEqual(soloUno(BOTONES_USUARIO, EDITAR), ['Edit message']);
assert.deepEqual(soloUno(BOTONES_ASISTENTE, EDITAR), []);

// Guardar: "Send" sí, "Cancel" NO. Confundirlos descarta la edición en silencio.
assert.deepEqual(soloUno(BOTONES_EDITOR, GUARDAR), ['Send']);
assert.ok(!GUARDAR.test('Cancel') && !GUARDAR.test('Cancelar'));
// Tampoco puede agarrar nada de la barra del turno antes de abrir el editor.
assert.deepEqual(soloUno(BOTONES_USUARIO, GUARDAR), []);

// More actions: es la puerta al regenerar, si algún día existe.
assert.deepEqual(soloUno(BOTONES_ASISTENTE, MAS), ['More actions']);

// Y el hallazgo que motivó todo esto: en esta build NO hay regenerar, ni en la
// barra ni en el menú. El adapter tiene que decirlo, no fallar en silencio.
assert.deepEqual(soloUno(BOTONES_ASISTENTE, REGENERAR), []);
assert.deepEqual(soloUno(MENU_MAS_ACCIONES, REGENERAR), []);
assert.match(src, /Branch in new chat y Read aloud/,
  'el error debe nombrar lo que sí ofrece el menú, para no parecer un bug de Aurora');

// El turno se elige por tener barra, no por ser el último del DOM.
assert.match(src, /const esperado = String\(turnId \|\| ''\)/,
  'regenerateLast debe aceptar la identidad del turno');
assert.match(src, /candidatos\.find\(\(\{ turno \}\) => String\(observe\.getTurnId\(turno\)/,
  'regenerateLast debe resolver el botón del turno indicado');
assert.match(src, /turnos\.find\(item => String\(observe\.getTurnId\(item\)/,
  'editTurn debe resolver el lapicito por turnId');
assert.match(src, /El turno de ChatGPT ya no está disponible/,
  'no debe caer silenciosamente a otro turno si falta la identidad');

console.log('ok - patrones de editar/regenerar contra los nombres reales de ChatGPT');
