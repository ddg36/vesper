import assert from 'node:assert/strict';
import fs from 'node:fs';

// El bug real (encontrado en vivo por CDP, no sólo por lectura de código):
// "Worked for…"/"Trabajó…" arranca DESMONTADO del DOM mientras está
// colapsado -- ni innerText ni textContent ven su contenido. La captura
// automática (tool_snapshot/search_tool_last) leía scope.innerText sin
// abrirlo primero, así que una tool nativa recién terminada quedaba
// invisible para siempre en una tab en background (donde el propio timer
// de auto-expandido de ChatGPT también puede quedar frenado). El botón está
// HERMANO del div [data-message-author-role="assistant"], no adentro: había
// que buscarlo en `scope` (la section entera del turno), no en
// `answerScope` (el div angosto) -- ese fue el bug real del primer intento.

const relay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8');
const deliver = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');

assert.match(relay, /const botonesDeTrabajo = raiz => \[\.\.\.\(raiz\?\.querySelectorAll\?\.\('button,\[role="button"\]'\) \|\| \[\]\)\]\s*\n\s*\.filter\(boton => ES_BOTON_TRABAJO\.test\(boton\.textContent \|\| ''\)\);/,
  'debe existir un filtro de botones que sólo mire "Worked for/Trabajó"');

const expandFn = relay.slice(
  relay.indexOf('const expandirTrabajoNativo'),
  relay.indexOf('const generatedImages'),
);
assert.match(expandFn, /botonesDeTrabajo\(turn\)/,
  'expandirTrabajoNativo debe abrir SÓLO los botones de trabajo');
assert.doesNotMatch(expandFn, /botonesDePensamiento\(turn\)|botonesDeRazonamiento\(turn\)/,
  'expandirTrabajoNativo no debe tocar el razonamiento -- eso rompería la regla de "captura automática no muta thinking"');
assert.doesNotMatch(expandFn, /visibleStop\(\)/,
  'a diferencia de expandirRazonamientoSiSeguro, éste debe poder llamarse aunque haya un stop visible: el panel ya colapsado significa que esa tool nativa ya terminó');

assert.match(relay, /expandNativeToolSummary: expandirTrabajoNativo,/,
  'debe exponerse por observe para que cdp-deliver.js lo pueda llamar');

// tool_snapshot y search_tool_last deben llamar a expandNativeToolSummary
// ANTES de leer innerText, pasando `scope` (no `answerScope`, que es el div
// angosto sin el botón hermano), y esperar a que React monte el contenido
// antes de leer -- el click no actualiza el DOM en el mismo tick.
for (const [label, needle] of [
  ['tool_snapshot', "p.observe?.expandNativeToolSummary?.(scope)"],
  ['search_tool_last', "provider.observe?.expandNativeToolSummary?.(scope)"],
]) {
  assert.ok(deliver.includes(needle), `${label} debe expandir "Worked for" pasando scope, no answerScope`);
}
assert.doesNotMatch(deliver, /expandNativeToolSummary\?\.\(answerScope \|\| scope\)/,
  'regresión real encontrada en vivo: answerScope no contiene el botón hermano, expandir ahí no hace nada');
assert.match(deliver, /expandNativeToolSummary\?\.\(scope\)\)\s*\{\s*\n\s*await new Promise\(resolve => setTimeout\(resolve, 80\)\);/,
  'debe esperar a que el click de React se refleje en el DOM antes de leer innerText');

// Pedido explícito del usuario: si hay una tool "normal" (fenced directo en
// la respuesta) y una tool revelada dentro de "Worked for…", gana la que
// aparece ÚLTIMA en el documento -- no una prioridad fija por tipo. Eso exige
// escanear TODO el turno (scope, que incluye el hermano "Worked for…") en
// vez de sólo answerScope, que nunca lo contenía.
assert.match(relay, /getThinkingHosts: turn => botonesDePensamiento\(turn\)\.map\(boton => boton\.parentElement \|\| boton\),/,
  'debe exponerse la lista de contenedores de "Thought for…" para poder excluirlos al ampliar el escaneo');
for (const [label, expandVar] of [['tool_snapshot', 'p'], ['search_tool_last', 'provider']]) {
  const thinkingHostsNeedle = `${expandVar}.observe?.getThinkingHosts?.(scope)`;
  assert.ok(deliver.includes(thinkingHostsNeedle), `${label} debe pedir los hosts de pensamiento para excluirlos`);
}
assert.match(deliver, /const preScanRoot = p\.id === 'chatgpt' \? scope : \(answerScope \|\| scope\);/,
  'tool_snapshot debe re-cercar <pre> en todo el turno para ChatGPT, no sólo en answerScope');
assert.match(deliver, /const preScanRoot = provider\.id === 'chatgpt' \? scope : \(answerScope \|\| scope\);/,
  'search_tool_last debe re-cercar <pre> en todo el turno para ChatGPT, no sólo en answerScope');
assert.match(deliver, /thinkingHosts\.some\(host => host\?\.contains\?\.\(pre\)\)\) continue;/,
  'un <pre> dentro de "Thought for…" nunca debe convertirse en candidato ejecutable, aunque se amplíe el escaneo');

console.log('CHATGPT_WORKED_NATIVE_EXPAND_OK');
