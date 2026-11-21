// El indexador es la base de "Aurora in Chrome": si marca mal qué es
// irreversible, el gate de aprobacion no sirve de nada.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// Se extrae _indexar del modulo y se corre contra un DOM simulado.
const fuente = readFileSync('extensions/aihub/background/page-agent.js', 'utf8');
const cuerpo = fuente.slice(fuente.indexOf('function _indexar'), fuente.indexOf('function _actuar'));
// El patron vive UNA vez en el modulo y viaja como argumento; el test lo
// extrae de ahi para no volver a escribirlo (y para que fallar si cambia).
const PATRON = fuente
  .slice(fuente.indexOf('const PATRON_RIESGO'), fuente.indexOf("].join('|')"))
  .split(/\r?\n/).slice(1)
  .join(' ').split(',')
  .map(x => x.trim().replace(/^'|'$/g, ''))
  .filter(Boolean)
  .join('|');
assert.ok(PATRON.includes('delete') && PATRON.includes('comprar'),
  `no se pudo extraer el patron de riesgo del modulo: ${PATRON.slice(0, 80)}`);

function elemento({ tag, type, text, aria, disabled, editable, w = 40, h = 20 }) {
  const attrs = { type, 'aria-label': aria };
  const el = {
    tagName: tag.toUpperCase(),
    innerText: text || '', textContent: text || '',
    disabled: Boolean(disabled), isContentEditable: Boolean(editable),
    value: '', _attrs: { ...attrs },
    getAttribute: k => el._attrs[k] ?? null,
    setAttribute: (k, v) => { el._attrs[k] = v; },
    removeAttribute: k => { delete el._attrs[k]; },
    getBoundingClientRect: () => ({ width: w, height: h }),
  };
  return el;
}

function correr(elementos) {
  const ctx = {
    console,
    getComputedStyle: () => ({ visibility: 'visible', display: 'block', opacity: '1' }),
    location: { href: 'https://ejemplo.test/form' },
    document: {
      title: 'Formulario',
      body: { innerText: 'contenido', scrollHeight: 800 },
      querySelector: () => null,
      querySelectorAll: sel => (sel.startsWith('[data-aurora-idx]') ? [] : elementos),
    },
    scrollY: 0,
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  return vm.runInContext(`${cuerpo}\n_indexar(${JSON.stringify(PATRON)});`, ctx);
}

// --- clasificacion de riesgo ---
const snap = correr([
  elemento({ tag: 'a', text: 'Documentación' }),
  elemento({ tag: 'button', text: 'Mostrar más' }),
  elemento({ tag: 'input', type: 'text', aria: 'Buscar' }),
  elemento({ tag: 'button', text: 'Enviar formulario' }),
  elemento({ tag: 'input', type: 'submit', aria: 'OK' }),
  elemento({ tag: 'button', text: 'Eliminar cuenta' }),
  elemento({ tag: 'button', text: 'Comprar ahora' }),
  elemento({ tag: 'button', text: 'Aceptar todas las cookies' }),
]);

const porTexto = Object.fromEntries(snap.elementos.map(e => [e.texto || e.tag, e]));
for (const seguro of ['Documentación', 'Mostrar más']) {
  assert.equal(porTexto[seguro].riesgoso, false, `${seguro} deberia ser seguro`);
}
for (const peligro of ['Enviar formulario', 'Eliminar cuenta', 'Comprar ahora', 'Aceptar todas las cookies']) {
  assert.equal(porTexto[peligro].riesgoso, true, `${peligro} deberia marcarse irreversible`);
}
// Un submit sin texto sospechoso igual es irreversible.
assert.equal(snap.elementos.find(e => e.tag === 'input:submit').riesgoso, true,
  'type=submit es irreversible aunque el texto sea inocente');

// --- los campos no se marcan riesgosos: escribir no es enviar ---
const campo = snap.elementos.find(e => e.tag === 'input:text');
assert.equal(campo.campo, true);
assert.equal(campo.riesgoso, false, 'escribir en un campo no es la accion irreversible');

// --- indices consecutivos y firma estable ---
assert.equal(JSON.stringify(snap.elementos.map(e => e.idx)),
  JSON.stringify([...snap.elementos.keys()]), 'indices deben ser 0..n');
const snap2 = correr([
  elemento({ tag: 'a', text: 'Documentación' }),
  elemento({ tag: 'button', text: 'Mostrar más' }),
  elemento({ tag: 'input', type: 'text', aria: 'Buscar' }),
  elemento({ tag: 'button', text: 'Enviar formulario' }),
  elemento({ tag: 'input', type: 'submit', aria: 'OK' }),
  elemento({ tag: 'button', text: 'Eliminar cuenta' }),
  elemento({ tag: 'button', text: 'Comprar ahora' }),
  elemento({ tag: 'button', text: 'Aceptar todas las cookies' }),
]);
assert.notEqual(snap2.firma, snap.firma,
  'un DOM reconstruido con botones idénticos debe invalidar la firma anterior');
const same = correr([elemento({ tag: 'button', text: 'Mismo nodo' })]);
assert.match(same.firma, /-1$/, 'firma de un elemento');

// Si la pagina cambia, la firma cambia: es lo que invalida los indices viejos.
const snap3 = correr([elemento({ tag: 'a', text: 'Otra cosa' })]);
assert.notEqual(snap3.firma, snap.firma, 'una pagina distinta debe cambiar la firma');

// --- lo invisible y lo deshabilitado no se indexa ---
const conRuido = correr([
  elemento({ tag: 'button', text: 'Visible' }),
  elemento({ tag: 'button', text: 'Diminuto', w: 1, h: 1 }),
  elemento({ tag: 'button', text: 'Apagado', disabled: true }),
  elemento({ tag: 'input', type: 'hidden', aria: 'oculto' }),
]);
assert.equal(JSON.stringify(conRuido.elementos.map(e => e.texto)), JSON.stringify(['Visible']),
  'solo lo visible y usable debe indexarse');

const iconSafety = correr([
  elemento({ tag: 'button', aria: 'Pagar ahora' }),
  elemento({ tag: 'button' }),
]);
assert.equal(iconSafety.elementos[0].riesgoso, true,
  'an icon button with aria-label Pay must require confirmation');
assert.equal(iconSafety.elementos[1].riesgoso, true,
  'an unlabeled icon button must be treated as unknown-risk');
const secretField = elemento({ tag: 'input', type: 'text' });
secretField.value = 'PRIVATE_DRAFT_8192';
const privatePage = correr([secretField]);
assert.equal(privatePage.elementos.length, 1);
assert.equal(privatePage.elementos[0].campo, true);
assert.ok(!JSON.stringify(privatePage).includes('PRIVATE_DRAFT_8192'),
  'browser.read must not serialize contents of unlabeled editable fields');

console.log('PAGE_AGENT_OK');
