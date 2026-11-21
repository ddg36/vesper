import assert from 'node:assert/strict';
import fs from 'node:fs';

// Bug real reportado por el usuario y reproducido en vivo por CDP: mandar un
// mensaje a DeepSeek A TRAVÉS DE AURORA CHAT (el flujo real, no una prueba
// aislada) nunca activaba el watcher de background ni el símbolo de
// "procesando/capturando" en la tab -- aunque provider-lifecycle.js SÍ
// registraba la generación internamente (stats.starts subía, gracias al fix
// de notifySubmit). El disparador correcto no es "quién mandó el mensaje" --
// es que ARRANCÓ a generar (el botón Stop), sin importar si fue un click de
// CDP o un click real. En vigilia/ciclo.js ese trigger (el sensor DOM) está
// deshabilitado a propósito (autoridad 'cdp_authoritative'), así que nadie
// más lo pedía para DeepSeek/Qwen (a diferencia de ChatGPT, que ya tiene su
// propio ensure_watch en relay-chatgpt.js).

const lifecycle = fs.readFileSync('extensions/aihub/content-scripts/relay/provider-lifecycle.js', 'utf8');

const beginGeneration = lifecycle.slice(
  lifecycle.indexOf('function beginGeneration'),
  lifecycle.indexOf('function stopGeneration'),
);
assert.match(beginGeneration, /if \(!run\.ownedByCloudAsk\) \{/,
  'el pane cloud-ask ya maneja su propio ciclo síncrono -- no debe pedir un watch redundante');
assert.match(beginGeneration, /window\.postMessage\(\{\s*\n\s*type: 'AURORA_VIGILIA_STEERING', action: 'ensure_watch',/,
  'debe pedir el watch con el MISMO puente que ya usa arranque.js (compartido con ChatGPT), no uno nuevo');
assert.match(beginGeneration, /const baselineTurnIds = \[\.\.\.run\.baselineIds\];/,
  'sin baseline, background trata cualquier tool que encuentre como historial viejo y nunca la autoejecuta');
assert.match(beginGeneration, /baselineTurnIds, baselineTurnId: baselineTurnIds\.at\(-1\) \|\| '',/);

// El aviso debe salir DESPUÉS de emit('start', ...) -- confirma que se apoya
// en el mismo run/baseline ya construido, no un cálculo aparte.
const idxEmit = beginGeneration.indexOf("emit('start', {");
const idxAviso = beginGeneration.indexOf("if (!run.ownedByCloudAsk) {");
assert.ok(idxEmit >= 0 && idxAviso > idxEmit,
  'el aviso de ensure_watch debe ir después de emitir el start, usando el mismo run');

console.log('PROVIDER_LIFECYCLE_ENSURE_WATCH_OK');
