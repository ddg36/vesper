import assert from 'node:assert/strict';
import fs from 'node:fs';

// Bug reportado: el chip de progreso (arriba-centro) muestra el tiempo
// transcurrido, pero se quedaba pegado en el valor de cuando arrancó (a
// veces "0"). Causa real: background sólo manda un elapsedMs fresco en
// momentos puntuales (arrancar la tool, cambiar de fase) -- nunca en medio
// de una ejecución larga -- y el widget no tenía ningún reloj propio: sólo
// volvía a pintar cuando llegaba un mensaje nuevo. Una tool de 30s se veía
// exactamente igual en el segundo 1 que en el segundo 29.

const progreso = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/progreso-isolated.js', 'utf8');

// Debe existir un latido propio que repinte sin depender de mensajes nuevos.
assert.match(progreso, /let tickTimer = null;/);
assert.match(progreso, /if \(active && !tickTimer\) tickTimer = setInterval\(render, 500\);/,
  'mientras haya algo que mostrar debe haber un intervalo propio recalculando el tiempo');
assert.match(progreso, /else if \(!active && tickTimer\) \{ clearInterval\(tickTimer\); tickTimer = null; \}/,
  'debe apagar el latido cuando no hay nada que mostrar -- no dejarlo corriendo en vacío');
assert.match(progreso, /if \(tickTimer\) \{ clearInterval\(tickTimer\); tickTimer = null; \}/,
  'dispose debe apagar el latido, si no queda corriendo tras destruir el widget');

// show() debe anclar un startedAtMs ESTABLE la primera vez que ve un
// requestId, y preservarlo en mensajes posteriores de la misma tool -- sin
// esto, cada mensaje nuevo resetearía el reloj y el tiempo mostrado saltaría
// hacia atrás en vez de seguir acumulando.
const showFn = progreso.slice(progreso.indexOf('function show(message)'), progreso.indexOf('function setTurnIndicator'));
assert.match(showFn, /const startedAtMs = previous\?\.startedAtMs \?\? \(Date\.now\(\) - Number\(message\.elapsedMs \|\| 0\)\);/,
  'debe anclar el arranque real (restando el elapsedMs que ya traía el primer mensaje), y preservarlo en mensajes siguientes');
assert.match(showFn, /runs\.set\(id, \{ \.\.\.previous, \.\.\.message, phase, ts: Date\.now\(\), startedAtMs \}\);/);

// El texto de tiempo debe recalcularse contra reloj real (Date.now() -
// startedAtMs), no repetir el elapsedMs viejo del último mensaje.
assert.match(progreso, /timeEl\.textContent = fmtElapsed\(active\.startedAtMs \? Date\.now\(\) - active\.startedAtMs : active\.elapsedMs\);/,
  'el tiempo de una tool en curso debe recalcularse en vivo, no repetir el snapshot del último mensaje');
assert.match(progreso, /timeEl\.textContent = fmtElapsed\(Date\.now\(\) - turnStartedAtMs\);/,
  'el estado sintético (esperando que aparezca una tool) también debe ser un contador en vivo, no un timestamp fijo "Desde HH:MM"');

// El texto estático "Desde HH:MM" quedó reemplazado por el contador en vivo.
assert.doesNotMatch(progreso, /Desde \$\{new Date/,
  'no debe quedar el formato de hora fija -- eso era lo que "se quedaba en 0" (nunca avanzaba)');

console.log('PROGRESO_LIVE_TIMER_OK');
