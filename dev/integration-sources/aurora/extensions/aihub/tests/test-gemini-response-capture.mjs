import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');

const gemini = read('extensions/aihub/content-scripts/relay/providers/relay-gemini.js');
const core = read('extensions/aihub/content-scripts/relay/relay-core.js');
const reinjector = read('extensions/aihub/background/relay-reinjector.js');
const cloudAsk = read('ui/components/shared/cloud-ask.js');
const cloudChat = read('ui/modules/ai-chat/scripts/chat/cloud.js');
const writer = read('extensions/aihub/content-scripts/vigilia/dom/escritor/escritor.js');
const progressBridge = read('extensions/aihub/content-scripts/vigilia/puente/progreso-isolated.js');
const isolatedBridge = read('extensions/aihub/content-scripts/vigilia/puente/puente-isolated.js');
const auroraBridge = read('extensions/aihub/aurora-bridge.js');

assert.match(gemini, /message-content/,
  'Gemini debe reconocer la superficie moderna que contiene el texto del modelo');
assert.match(gemini, /data-message-author-role="assistant"/,
  'Gemini debe conservar un fallback semántico para respuestas del asistente');
assert.match(gemini, /const assistantTurns = \(\) => topLevel/,
  'los fallbacks anidados deben colapsarse a un solo turno');
assert.match(gemini, /roots\.length === 1 \? roots\[0\] : \(turn \|\| null\)/,
  'varios bloques hermanos deben leerse desde el turno común, sin cortar la respuesta');
assert.match(gemini, /data-test-id\*="stop"/,
  'el control Stop moderno de Gemini debe poder encontrarse');
assert.match(gemini, /authoritativeStop: true/,
  'la desaparición del Stop debe finalizar el indicador de escritura de Aurora');
assert.match(gemini, /generatedTurnIds = new WeakMap/,
  'los turnos sin ID explícito necesitan identidad estable mientras el DOM siga vivo');
assert.match(gemini, /composer\.querySelectorAll\('gem-media-attachment'\)/,
  'Gemini debe verificar adjuntos sólo dentro del composer activo');
assert.match(gemini, /const expected = before \+ files\.length/,
  'Gemini debe esperar todas las tarjetas solicitadas, no sólo cualquier cambio global');
assert.match(gemini, /now - pasteAt >= 3500 && now - stableSince >= 1800/,
  'Gemini debe esperar estabilidad continua del adjunto antes de insertar el prompt');
assert.match(gemini, /timeoutMs: 120000/,
  'una subida lenta no puede convertirse en falso rechazo por timeout corto de UI');
assert.match(gemini, /input instanceof HTMLTextAreaElement[\s\S]*HTMLInputElement/,
  'Gemini debe soportar el textarea moderno además del composer contenteditable anterior');
assert.match(gemini, /Object\.getOwnPropertyDescriptor\(proto, 'value'\)\?\.set/,
  'el textarea moderno debe escribirse con el setter nativo para reconciliar el framework');
assert.match(gemini, /input\.dispatchEvent\(new InputEvent\('input'/,
  'la escritura nativa debe emitir input para habilitar Send');
assert.match(gemini, /id: 'gemini', version: 14/,
  'el cambio de contrato del composer debe invalidar adapters Gemini viejos');
assert.doesNotMatch(gemini, /all\(SELECTORS\.attachmentPreview\)\.length > before/,
  'attachFiles no debe volver a contar previews globales del documento');

assert.match(core, /getUserTurns\?\.\(\) \|\| \[\]\)\.map\(idContainer\)/,
  'la línea base del usuario debe usar la misma identidad que el adaptador');
assert.match(core, /texts: new Map\(base0\.map/,
  'la línea base debe recordar el texto de cada nodo existente');
assert.match(core, /base\.texts\?\.has\(c\)/,
  'un model-response reutilizado debe poder convertirse en el target activo');
assert.match(core, /watchGenerationCompletion\(programarCierreProveedor(?:,|\))/,
  'el final de red de Gemini debe cerrar el stream sin esperar el timeout de idle');
assert.match(core, /provider_completion_deferred[\s\S]*aurora_tool_pending/,
  'el final de red de una tool debe conservar abierto el stream hasta la respuesta posterior');
assert.match(core, /__vigiliaValidar\?\.validar\?\.\(texto\)\?\.ok === true/,
  'el relay debe delegar el reconocimiento de tools al parser real de Aurora Tools');
assert.doesNotMatch(core, /const vigiliaPresente = Boolean/,
  'la presencia de Vigilia no puede congelarse antes de que termine de cargar');
assert.match(core, /turnId: chunkPend\.turnId/,
  'cada chunk debe conservar la identidad del turno para reconciliar tools y texto como Pi RPC');
assert.match(cloudChat, /currentUiId/,
  'Aurora Chat debe separar la tarjeta de tool de la respuesta posterior');
assert.match(cloudChat, /esAckInternoAurora/,
  'los ACK waiting del protocolo no deben renderizarse como respuesta humana');
assert.match(cloudChat, /_relayToolVisualPendiente/,
  'una tool muy rápida debe conservar sus eventos hasta que exista su tarjeta');
assert.match(gemini, /readUser: turn/,
  'Gemini debe separar el contenido del usuario de su etiqueta accesible');
assert.match(core, /__auroraRelayInternalDelivery/,
  'el relay debe distinguir entregas internas de mensajes humanos');
assert.match(writer, /__auroraRelayInternalDelivery\?\.register/,
  'Vigilia debe registrar sus entregas sin cambiar el transporte de Aurora Tools');
assert.match(progressBridge, /AURORA_VIGILIA_PROGRESS_EVENT/,
  'el progreso en un iframe debe cruzar al relay aunque sender.tab no exista');
assert.match(isolatedBridge, /mensaje\?\.type === 'VIGILIA_EJECUTAR'[\s\S]*reflejarProgreso/,
  'el origen iframe debe reflejar el progreso visual sin asumir la ejecución de Aurora Tools');
assert.match(auroraBridge, /t === 'AURORA_AGENTIC_PROGRESS'/,
  'el bridge debe entregar el progreso visual del pane a Aurora Chat');
assert.doesNotMatch(auroraBridge, /clearLlmFrames\(\)/,
  'recargar Aurora UI no debe destruir los iframes de proveedores activos');
assert.doesNotMatch(auroraBridge, /AURORA_LLM_SESSION_URL|LLM_SESSION_URL/,
  'la persistencia de sesiones debe permanecer en el camino CDP');

assert.match(reinjector, /const BASE_MAIN = \[[\s\S]*relay-contract\.js[\s\S]*relay-utils\.js/,
  'el reinjector debe conservar los cimientos compartidos del relay');
assert.match(reinjector, /const CONTEXT_MAIN = \['content-scripts\/relay\/relay-context\.js'\]/,
  'el reinjector debe poder restaurar el contexto de pane tras una navegación');

assert.match(cloudChat, /signal: runController\.signal/,
  'el botón Stop debe cancelar la espera activa de AI Chat');
assert.match(cloudAsk, /signal\?\.addEventListener\?\.\('abort', onAbort/,
  'askCloud debe resolver inmediatamente cuando el usuario cancela');

console.log('OK — Gemini: captura moderna, identidad consistente y recuperación de nodos reutilizados');
