import assert from 'node:assert/strict';
import fs from 'node:fs';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const widget = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/steering-isolated.js', 'utf8');

// Attach ya no sólo "guarda para la próxima tool": si la conversación está
// libre (nada ejecutando y el último mensaje visible no es una tool), lo
// manda directo al chat como mensaje normal en vez de dejarlo en cola para
// siempre.
const steeringBlock = background.slice(
  background.indexOf("_vigiliaTipo === 'VIGILIA_STEERING_SET_CDP'"),
  background.indexOf("_vigiliaTipo === 'VIGILIA_STEERING_GET_CDP'"),
);
assert.match(steeringBlock, /_vigiliaExecutions\.values\(\)\]\.some\(run => _auroraSameSession/,
  'debe chequear si hay una tool ejecutándose para este owner');
assert.match(steeringBlock, /_vigiliaCdpSnapshot\(owner\)/,
  'debe tomar un snapshot para saber si el último mensaje es una tool');
assert.match(steeringBlock, /snapshot\?\.generating === true \|\| snapshot\?\.hallazgo\?\.ok === true/,
  'generando o con un tool request visible cuenta como ocupado');
assert.match(steeringBlock, /deliverFeedback\(\{[\s\S]{0,80}\.\.\.target, text,/,
  'si está libre debe entregar el texto directo por CDP, no encolarlo');
assert.match(steeringBlock, /mode: 'sent_now'/);
assert.match(steeringBlock, /fallback: true/,
  'si el envío directo falla, el mensaje no debe perderse -- cae a la cola');

// El widget debe distinguir el nuevo modo del "en cola" de siempre.
assert.match(widget, /result\.mode === 'sent_now'/);
assert.match(widget, /queued = false; queuedChars = 0[\s\S]{0,150}temporary\('sent', 'Enviado al chat'/);

// Bug reportado: escribir en cualquier campo del widget terminaba tecleando
// en el composer real de la IA porque el keydown/input burbujeaba fuera del
// shadow root. Debe cortarse ahí, para todos los campos, no sólo el textarea
// principal.
assert.match(widget, /for \(const type of \['keydown', 'keyup', 'keypress', 'input', 'beforeinput'\]\)/);
assert.match(widget, /shadow\.addEventListener\(type, event => event\.stopPropagation\(\)\)/);

// Bug reportado: el composer de steering de Aurora Chat (assistant-cloud)
// quedaba pegado en "queued" para siempre — el SW nunca avisaba que el
// mensaje encolado ya se consumió al entregarlo con el resultado de la tool.
const deliverCdp = background.slice(
  background.indexOf('async function _vigiliaDeliverCdp'),
  background.indexOf('const target = _vigiliaCdpTarget(owner);', background.indexOf('async function _vigiliaDeliverCdp')),
);
assert.match(deliverCdp, /const steering = _vigiliaConsumirSteering\(owner\);/);
assert.match(deliverCdp, /if \(steering\?\.text\) \{[\s\S]*_emitVigiliaProgress\(msg, sender, 'delivering', \{\s*steeringAttached: true, steeringChars: steering\.text\.length,/,
  'consumir el steering encolado debe avisarle a Aurora Chat (steeringAttached) para que el composer salga de "queued"');

console.log('VIGILIA_ATTACH_SEND_NOW_OK');
