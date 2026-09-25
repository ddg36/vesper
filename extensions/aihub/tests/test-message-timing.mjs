import assert from 'node:assert/strict';
import fs from 'node:fs';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const steering = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/steering-isolated.js', 'utf8');
const arranque = fs.readFileSync('extensions/aihub/content-scripts/vigilia/arranque.js', 'utf8');
const ajustes = fs.readFileSync('ui/modules/ajustes/view/ajustes.js', 'utf8');

// background: cache + resolver + persistencia en DB (no chrome.storage)
assert.match(background, /const MESSAGE_TIMING_SETTING = 'messageTiming'/, 'clave de ajustes messageTiming');
assert.match(background, /function _resolveMessageDelay\(kind, owner\)/, 'resolver de retardo por-tab/global');
assert.match(background, /_persistMessageTiming[\s\S]{0,200}\/db\/ajustes\/\$\{MESSAGE_TIMING_SETTING\}/,
  'persiste en la DB de Vesper vía /db/ajustes');
assert.ok(!/chrome\.storage\.[a-z]+\.set\([^)]*messageTiming/i.test(background),
  'el retardo NO se guarda en chrome.storage');

// background: el retardo de tool va en la PROCESACIÓN (antes de ejecutar), no en el envío
assert.match(background, /const retardoLectura = _resolveMessageDelay\('tool', owner\);[\s\S]{0,1600}await _vigiliaExecuteRequest\(request/,
  'retardo de tool: espera ANTES de ejecutar la tool');
assert.ok(!/_resolveMessageDelay\('tool'[\s\S]{0,400}deliverFeedback/.test(background),
  'el retardo de tool NO está en el envío del resultado (_vigiliaDeliverCdp)');
assert.match(background, /_resolveMessageDelay\('autoContinue', watch\.owner[\s\S]{0,300}await _vigiliaPause\(retardo\)/,
  'retardo de autocontinuar: control propio, antes del "continúa"');

// autocontinuar: su config (incl. prompt custom) también en la DB, no chrome.storage
assert.match(background, /const VESPER_AUTO_CONTINUE_SETTING = 'autoContinue'/, 'clave de ajustes autoContinue');
assert.match(background, /_vigiliaLoadAutoContinue[\s\S]{0,400}fetch\(`\$\{VESPER\}\/db\/ajustes\/\$\{VESPER_AUTO_CONTINUE_SETTING\}`/,
  'autocontinuar se carga desde la DB');
assert.match(background, /function _vigiliaPersistAutoContinue\(\)[\s\S]{0,900}\/db\/ajustes\/\$\{VESPER_AUTO_CONTINUE_SETTING\}`, \{\s*method: 'PUT'/,
  'autocontinuar se persiste en la DB con PUT');
assert.ok(!/chrome\.storage\.local\.set\(\{\s*\[VESPER_AUTO_CONTINUE_LOCAL\]/.test(background),
  'autocontinuar ya NO escribe en chrome.storage (sólo migración de lectura)');
// cuenta regresiva visible + corte por stop durante la espera
assert.match(background, /for \(let n = Math\.ceil\(retardoLectura \/ 1000\); n > 0; n -= 1\)[\s\S]{0,200}_vigiliaShowCdpWatchIndicator\(owner, `Vesper: \$\{n\}`\)/,
  'cuenta regresiva en el borde: "Vesper: N"');
assert.match(background, /if \(!_vesperRunAlive\(watch\) \|\| controller\.signal\.aborted\) \{ cancelado = true; break; \}/,
  'un stop durante la cuenta regresiva aborta sin ejecutar');
assert.match(background, /_emitVigiliaProgress\(request, sender, 'countdown'/, 'la card top-center también muestra la cuenta');

// persistencia: sobrevive recarga de la extensión (se carga en cada arranque del SW)
assert.match(background, /const _messageTimingReady = _loadMessageTiming\(\);/, 'el SW carga el retardo desde la DB al arrancar');

// background: handlers de mensaje + tipo CDP por-tab
assert.match(background, /msg\.type === 'VESPER_MSG_TIMING_GET'/, 'handler GET global');
assert.match(background, /msg\.type === 'VESPER_MSG_TIMING_SET'/, 'handler SET global');
assert.match(background, /_vigiliaTipo === 'VIGILIA_MSG_TIMING_CDP'/, 'tipo CDP para override por-tab');
assert.match(background, /_vigiliaAutoContinueKey\(owner\)[\s\S]{0,400}perTab\[key\]/,
  'el override por-tab usa la misma key que el autocontinuar');

// steering: 5º botón + panel, sin localStorage
assert.match(steering, /class="btn timing-btn"/, '5º botón en la columna');
assert.match(steering, /class="panel timing-panel"/, 'panel de retardo');
assert.match(steering, /function requestTiming\(action, config, cb\)/, 'get/set por el canal de steering');
assert.match(steering, /action: action === 'set' \? 'message_timing_set' : 'message_timing_get'/, 'acciones de timing');
assert.match(steering, /timingTab = data\.tab \|\| \{\}/, 'el estado por-tab viene del ACK del SW, no de storage');

// steering prompts = biblioteca de Vesper (/db/prompts subtipo='steering'), sin storage del navegador
assert.ok(!/localStorage|sessionStorage/.test(steering.replace(/\/\/.*$/gm, '')),
  'la columna de steering NO usa localStorage/sessionStorage (fuera de comentarios)');
assert.match(steering, /function requestPrompts\(op, payload, cb\)/, 'CRUD de prompts por el canal de steering');
assert.match(steering, /action: `steering_prompts_\$\{op\}`/, 'acciones steering_prompts_*');
assert.match(steering, /const SEED_PROMPTS = \[/, 'los prompts base son sólo semilla');
assert.match(steering, /requestPrompts\('seed'/, 'siembra los builtins si la biblioteca está vacía');
assert.match(steering, /requestPrompts\('history_add', \{ contenido: limpio \}\)/, 'historial → /db/prompts/historial');
assert.match(background, /_vigiliaTipo === 'VIGILIA_STEERING_PROMPTS_CDP'/, 'dispatcher CRUD de prompts');
assert.match(background, /subtipo=steering[\s\S]{0,200}\/db\/prompts\?subtipo=steering|\/db\/prompts\?subtipo=steering/,
  'lista desde /db/prompts filtrando subtipo=steering');
assert.match(background, /STEERING_PROMPTS_SEED_FLAG = 'steeringPromptsSeeded'/, 'flag de siembra única');
assert.match(background, /_steeringSeedPromise/, 'siembra con single-flight');

// arranque: puente hacia background
assert.match(arranque, /data\.action === 'message_timing_get' \|\| data\.action === 'message_timing_set'/,
  'alSteering rutea las acciones de timing');
assert.match(arranque, /data\.action\.startsWith\('steering_prompts_'\)/,
  'alSteering rutea el CRUD de prompts');
assert.match(arranque, /type: 'VIGILIA_MSG_TIMING_CDP'/, 'pide al background por CDP puente');

// ajustes: control global reusa Chip + VesperRange, carga y guarda por DB
assert.match(ajustes, /import \{[^}]*VesperRange[^}]*\} from '\.\.\/\.\.\/\.\.\/components\/index\.js/, 'reusa VesperRange');
assert.match(ajustes, /getJSON\('\/db\/ajustes\/messageTiming'\)/, 'carga el retardo desde la DB');
assert.match(ajustes, /bgRequest\(\{ type: 'VESPER_MSG_TIMING_SET', config: clean \}\)/, 'guarda vía el SW (que persiste en DB)');
assert.match(ajustes, /Retardos de Vesper/, 'subsección visible en Ajustes');
assert.match(ajustes, /Antes de procesar una tool/, 'label deja claro: retardo ANTES de ejecutar la tool');

console.log('MESSAGE_TIMING_OK');
