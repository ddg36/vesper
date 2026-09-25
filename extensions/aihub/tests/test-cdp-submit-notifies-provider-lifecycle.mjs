import assert from 'node:assert/strict';
import fs from 'node:fs';

// Bug real reportado por el usuario: el modo "chat con la tab" de Vesper
// (mandar un mensaje a una tab real de DeepSeek/Qwen por CDP) nunca activaba
// el watcher ni detectaba el botón Stop -- las tools nunca se registraban.
//
// Causa: p.act.submit() dispara un click() SINTÉTICO a propósito (comentario
// existente: "nunca un mouse/teclado real de CDP"). Pero provider-lifecycle.js
// (el motor de detección de generación para DeepSeek/Qwen -- ChatGPT usa un
// motor distinto, vigilia/ciclo.js) sólo arranca a vigilar con eventos
// isTrusted:true (onInteraction: "if (event.isTrusted !== true) return;").
// Un submit por CDP jamás cumple eso, así que notifySubmit()/beginGeneration()
// nunca corrían para NINGÚN envío hecho por Vesper (ni mensajes nuevos ni
// feedback de tools, ya que deliverFeedback también pasa por op:'submit').

const deliver = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
const lifecycle = fs.readFileSync('extensions/aihub/content-scripts/relay/provider-lifecycle.js', 'utf8');

// provider-lifecycle.js debe exponer notifySubmit globalmente -- es lo que
// cdp-deliver.js necesita poder invocar desde el lado del proveedor.
assert.match(lifecycle, /globalThis\.__vesperProviderLifecycle = installation;/);
const installation = lifecycle.slice(lifecycle.indexOf('const installation = {'), lifecycle.indexOf('globalThis.__vesperProviderLifecycle = installation;'));
assert.match(installation, /notifySubmit,/,
  'notifySubmit debe estar expuesto en el objeto global -- sin esto no hay forma de avisar desde afuera');

// El guard real que bloqueaba todo: sólo eventos confiables cuentan como
// submit. Documentado acá para que quede claro por qué hace falta el aviso
// explícito en vez de esperar a que "algún" listener DOM lo detecte solo.
assert.match(lifecycle, /if \(event\.isTrusted !== true\) return;/,
  'el guard de isTrusted debe seguir existiendo -- confirma por qué un submit por CDP nunca lo disparaba solo');

// cdp-deliver.js: justo después de que p.act.submit() confirma que activó el
// envío, debe notificar a provider-lifecycle.js -- lo mismo que haría un
// click real, para el mismo turno que se acaba de mandar.
const opSubmit = deliver.slice(deliver.indexOf("if (op === 'submit') {"), deliver.indexOf("if (op === 'deliver_feedback')") === -1
  ? deliver.indexOf("if (op === 'submit') {") + 4000
  : deliver.indexOf("if (op === 'deliver_feedback')"));
assert.match(opSubmit, /try \{ activated = Boolean\(await Promise\.resolve\(p\.act\.submit\(input\)\)\); \}/);
assert.match(opSubmit, /if \(activated\) \{\s*\n\s*try \{ globalThis\.__vesperProviderLifecycle\?\.notifySubmit\?\.\('cdp_submit'\); \} catch \(_\) \{\}\s*\n\s*\}/,
  'debe notificar a provider-lifecycle.js sólo cuando el submit realmente activó, y sólo después de confirmarlo');

// deliverFeedback (usado para entregar el resultado de una tool) reusa el
// MISMO op:'submit' -- confirma que un solo fix arregla ambos casos (mensaje
// nuevo Y feedback de tool), no hace falta duplicar el aviso en dos lugares.
assert.match(deliver, /ultimoSubmit = await deliver\(\{ \.\.\.target, op: 'submit' \}\);/,
  'deliverFeedback debe pasar por el mismo op:\'submit\' que ya notifica');

console.log('CDP_SUBMIT_NOTIFIES_PROVIDER_LIFECYCLE_OK');
