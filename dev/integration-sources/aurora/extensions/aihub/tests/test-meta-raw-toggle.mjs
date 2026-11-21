// Toggle Tree/Raw del widget de codigo de Meta.
//
// Bug historico: el latch usaba un WeakSet. Una vez que se le pedia Raw a un
// widget, quedaba marcado "ya pedido" PARA SIEMPRE. Si el click no prendia
// (React no repintaba) o si Meta REUSABA el mismo .ur-code-block para la tool
// siguiente devolviendolo a Tree, nadie volvia a clickear: la tool siguiente se
// leia en Tree (un token por linea, ilegible) y validar.js no veia el JSON.
//
// El fix: WeakMap con reintento acotado (RAW_MAX_INTENTOS) + reset automatico
// cuando el contenido del widget cambia (firma distinta = tool nueva).
//
// No hay jsdom en el repo; este test verifica el contrato del codigo y ademas
// EJERCITA la logica del latch con un modelo fiel de sus reglas.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-meta.js', 'utf8');

// --- Contrato del codigo ---
assert.match(src, /const rawPedido = new WeakMap\(\)/, 'el latch debe ser WeakMap (recuperable), no WeakSet');
assert.doesNotMatch(src, /rawPedido = new WeakSet/, 'no debe volver al WeakSet sin recuperacion');
assert.match(src, /const RAW_MAX_INTENTOS = \d+/, 'debe declarar un tope de reintentos');
assert.match(src, /const firmaContenidoWidget = w =>/, 'debe calcular la firma de contenido del widget');
assert.match(src, /previo\.firma === firma && previo\.intentos >= RAW_MAX_INTENTOS/, 'debe cortar por intentos sobre la MISMA firma');
assert.match(src, /const intentos = \(previo && previo\.firma === firma\) \? previo\.intentos \+ 1 : 1;/, 'firma nueva reinicia el conteo');
assert.match(src, /rawPedido\.set\(w, \{ firma, intentos \}\)/, 'guarda firma + intentos');
assert.match(src, /if \(yaRaw\) \{ rawPedido\.delete\(w\); continue; \}/, 'al confirmarse Raw se limpia el latch');
assert.match(src, /const yaRaw = Boolean\(w\.querySelector\('pre'\)\)/, 'la senal primaria de Raw es la presencia de <pre>');

// --- Modelo de la logica del latch (fiel a las reglas del fix) ---
const RAW_MAX = 3;
const mkModel = () => {
  const latch = new WeakMap();
  return {
    latch,
    // devuelve 'click' si hay que clickear Raw, 'skip' si no
    decidir(widget) {
      const { pre, rawActivo, firma } = widget;
      const yaRaw = pre || rawActivo;
      if (yaRaw) { latch.delete(widget); return 'skip'; }
      const previo = latch.get(widget);
      if (previo && previo.firma === firma && previo.intentos >= RAW_MAX) return 'skip';
      const intentos = (previo && previo.firma === firma) ? previo.intentos + 1 : 1;
      latch.set(widget, { firma, intentos });
      return 'click';
    },
  };
};

const M = mkModel();

// 1. Widget Tree con contenido A: primer intento clickea.
const wA = { pre: false, rawActivo: false, firma: 'contenido-A' };
assert.equal(M.decidir(wA), 'click', 'primer pedido de Raw debe clickear');

// 2. React todavia no pinto (sigue Tree, misma firma): reintenta hasta el tope.
assert.equal(M.decidir(wA), 'click', 'reintento 2');
assert.equal(M.decidir(wA), 'click', 'reintento 3');
assert.equal(M.decidir(wA), 'skip', 'pasado el tope, no clickea mas sobre la misma firma');

// 3. React pinta el <pre>: ya Raw, se limpia el latch.
wA.pre = true;
assert.equal(M.decidir(wA), 'skip', 'con <pre> presente no clickea');
assert.equal(M.latch.has(wA), false, 'al estar Raw se limpia el latch');

// 4. EL BUG REPORTADO: el widget vuelve a Tree con CONTENIDO NUEVO (tool nueva).
//    Antes quedaba pegado en 'skip' para siempre. Ahora debe clickear de nuevo.
wA.pre = false;
wA.firma = 'contenido-B-tool-nueva';
assert.equal(M.decidir(wA), 'click', 'tool nueva (firma distinta) debe volver a forzar Raw');

// 5. Y si el mismo contenido nuevo necesita reintentos, tambien los tiene.
assert.equal(M.decidir(wA), 'click', 'reintento sobre la tool nueva');
assert.equal(M.decidir(wA), 'click', 'ultimo reintento sobre la tool nueva');
assert.equal(M.decidir(wA), 'skip', 'tope alcanzado para la tool nueva');

// 6. Un widget nuevo (otra tool en otro turno) arranca de cero.
const wB = { pre: false, rawActivo: false, firma: 'contenido-C' };
assert.equal(M.decidir(wB), 'click', 'widget nuevo clickea de entrada');

// 7. Si Meta marca Raw por atributo (aria-selected) sin <pre> aun, no clickea.
const wC = { pre: false, rawActivo: true, firma: 'contenido-D' };
assert.equal(M.decidir(wC), 'skip', 'Raw activo por atributo => no re-clickear (evita volver a Tree)');

console.log('META_RAW_TOGGLE_OK');
