import assert from 'node:assert/strict';
import fs from 'node:fs';

// ChatGPT tiene dos desplegables nativos que arrancan colapsados: "Thought
// for…"/"Pensó…" (razonamiento del modelo) y "Worked for…"/"Trabajó…"
// (resumen de una tool NATIVA suya: browsing, python, etc.). Antes se
// trataban igual: ambos se expandían y su contenido quedaba envuelto en
// [thinking] — el de "Worked" es contenido real, no razonamiento, y se
// perdía como si fuera pensamiento interno oculto.

const relay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8');

assert.match(relay, /const ES_BOTON_PENSAMIENTO = \/thought for\|pens\|razon\/i;/,
  '"pensó/razonó/thought for" siguen siendo razonamiento, sin tocar');
assert.match(relay, /const ES_BOTON_TRABAJO = \/worked for\|trabaj\/i;/,
  '"worked for"/"trabajó" es la tool nativa, no razonamiento');
assert.match(relay, /const ES_BOTON_RAZONAMIENTO = \/worked for\|thought for\|trabaj\|pens\|razon\/i;/,
  'para EXPANDIR (detectar qué desplegables hay) se sigue mirando ambos juntos');

// expandirRazonamientoSiSeguro debe seguir abriendo los dos tipos: usa la
// lista combinada, no sólo la de pensamiento.
const expandFn = relay.slice(
  relay.indexOf('const expandirRazonamientoSiSeguro'),
  relay.indexOf('const generatedImages'),
);
assert.match(expandFn, /botonesDeRazonamiento\(turn\)/,
  'expandir debe seguir abriendo tanto "Thought for" como "Worked for"');

// separarRazonamiento debe clasificar por botonesDePensamiento (sólo el
// razonamiento), NO por la lista combinada — así "Worked" cae en answerRoots.
const splitFn = relay.slice(
  relay.indexOf('const separarRazonamiento'),
  relay.indexOf('const thinkingByTurn'),
);
assert.match(splitFn, /botonesDePensamiento\(turn\)/,
  'separarRazonamiento debe usar SÓLO los botones de pensamiento para armar thinkingRoots');
assert.doesNotMatch(splitFn, /botonesDeRazonamiento\(turn\)/,
  'separarRazonamiento no debe volver a mezclar "Worked" dentro de thinkingRoots');

console.log('RELAY_CHATGPT_WORKED_BLOCK_OK');
