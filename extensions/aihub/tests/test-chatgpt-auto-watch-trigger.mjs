import assert from 'node:assert/strict';
import fs from 'node:fs';

// En modo CDP autoritativo (chatgpt) el sensor DOM que normalmente arma el
// watch automático (alEmpezar -> cliente.vigilar) está deshabilitado a
// propósito -- background.js es la única autoridad. Pero ese watch sólo
// arrancaba cuando Vesper ERA QUIEN mandaba el mensaje: si el proveedor
// responde a algo que no pasó por el flujo de envío de Vesper (el usuario
// escribió directo, o cualquier otro caso), nadie pedía el watch nunca y el
// turno (worked colapsado, pensamiento falso) se quedaba sin nadie mirándolo
// hasta un Reprocesar manual. El botón Stop es una señal simple y siempre
// presente de que algo arrancó a generar -- alcanza como trigger.

const relay = fs.readFileSync('extensions/aihub/content-scripts/relay/providers/relay-chatgpt.js', 'utf8');
const arranque = fs.readFileSync('extensions/aihub/content-scripts/vigilia/arranque.js', 'utf8');

// relay-chatgpt.js: al detectar la transición a "generando", debe pedir el
// watch -- no sólo capturar el pensamiento falso.
const instalar = relay.slice(
  relay.indexOf('const instalarCapturaPensamientoFalso'),
  relay.indexOf('const limpiarMarcaPensando'),
);
assert.match(instalar, /const turnIdsAntes = observe\.getAssistantTurns\(\)\.map\(observe\.getTurnId\)\.filter\(Boolean\);/,
  'debe capturar los turnIds de ANTES de que arranque la respuesta -- sin baseline, background nunca autoejecuta lo que encuentre');
assert.match(instalar, /baselineTurnIds: turnIdsAntes, baselineTurnId: turnIdsAntes\.at\(-1\) \|\| '',/,
  'debe mandar ese baseline junto con el pedido de watch');

// arranque.js: debe existir el handler que recibe ese pedido y lo traduce a
// VIGILIA_CDP_WATCH -- el mismo mensaje que cliente.vigilar() manda cuando sí
// lo dispara el sensor.
assert.match(arranque, /if \(data\.action === 'ensure_watch'\) \{\s*\n\s*asegurarWatchAutomatico\(\{\s*\n\s*baselineTurnIds: Array\.isArray\(data\.baselineTurnIds\) \? data\.baselineTurnIds : \[\],\s*\n\s*baselineTurnId: String\(data\.baselineTurnId \|\| ''\),\s*\n\s*\}\);\s*\n\s*return;\s*\n\s*\}/,
  'debe existir el action ensure_watch en el listener de VESPER_VIGILIA_STEERING, reenviando el baseline recibido');
const asegurar = arranque.slice(
  arranque.indexOf('const asegurarWatchAutomatico'),
  arranque.indexOf('const controlarAutoContinue'),
);
assert.match(asegurar, /type: 'VIGILIA_CDP_WATCH'/,
  'debe pedir el mismo tipo de watch que arma el sensor normalmente');
assert.match(asegurar, /activation: 'generation_start'/);
assert.match(asegurar, /baselineCaptured: baselineTurnIds\.length > 0 \|\| Boolean\(baselineTurnId\),/,
  'sin baseline, background trata cualquier tool que encuentre como historial viejo y nunca la ejecuta -- debe declararlo capturado cuando sí mandamos turnIds previos');
// Debe pasar origen con la identidad del pane -- sin esto background no
// puede resolver a qué tab/owner corresponde el watch.
assert.match(asegurar, /origen: \{\s*\n\s*sitio: location\.hostname,/,
  'debe declarar origen con la identidad del pane, igual que reprocesarUltimaTool');

console.log('CHATGPT_AUTO_WATCH_TRIGGER_OK');
