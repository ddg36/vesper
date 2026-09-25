import assert from 'node:assert/strict';
import fs from 'node:fs';

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const startup = fs.readFileSync('extensions/aihub/content-scripts/vigilia/arranque.js', 'utf8');
const widget = fs.readFileSync('extensions/aihub/content-scripts/vigilia/puente/steering-isolated.js', 'utf8');
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');

assert.match(background, /VESPER_AUTO_CONTINUE_LOCAL[\s\S]*chrome\.storage\.local/,
  'auto-continue state must survive extension, server, and browser restarts');
assert.match(background, /_vigiliaAutoContinueBaseline[\s\S]*turnId:[\s\S]*turnIds:[\s\S]*contentFingerprint:/,
  'the durable record must checkpoint only the latest observed conversation identity');
assert.match(background, /autocontinue-\$\{_vigiliaTextFingerprint[\s\S]*_vigiliaFlushAutoContinuePending/,
  'continue delivery must be idempotent across reloads');

const monitor = background.slice(
  background.indexOf('async function _vigiliaMonitorCdp'),
  background.indexOf('async function _vigiliaStartCdpWatch'),
);
const toolBranch = monitor.indexOf('if (hallazgo.ok)');
const normalBranch = monitor.indexOf('const auto = _vigiliaAutoContinueConfig(watch)');
assert.ok(toolBranch >= 0 && normalBranch > toolBranch,
  'tool requests must execute before auto-continue considers a normal response');
assert.doesNotMatch(monitor.slice(toolBranch, normalBranch), /autocontinue-\$\{/,
  'auto-continue must never inject its prompt in the tool execution branch');

assert.match(background,
  /action === 'toggle'[\s\S]*_vigiliaCdpSnapshot\(owner\)[\s\S]*baseline: _vigiliaAutoContinueBaseline/,
  'enabling >> must absorb everything currently visible as historical baseline');
assert.match(background,
  /En status \(reinyección\/reapertura\)[\s\S]*baselineCaptured: baseline\.captured === true/,
  'restoration must resume from the saved checkpoint instead of scanning history');
assert.match(background,
  /_vesperRecoverPersistentSupervision[\s\S]*_vigiliaLoadAutoContinue[\s\S]*tabId: null[\s\S]*action: 'status'/,
  'server/worker recovery must restore explicit loops by URL/pane without trusting stale tab IDs');

assert.match(startup, /VIGILIA_AUTO_CONTINUE_CDP/);
assert.match(startup, /__vigiliaArranque = \{ version: 4, arrancar \}/);
assert.match(reinjector, /VIGILIA_RUNTIME_VERSION = 4[\s\S]*VIGILIA_RUNTIME_MAIN[\s\S]*arranque-main\.js/,
  'an extension reload must replace the MAIN action listener without navigating the provider tab');
assert.match(startup, /auto_continue_toggle[\s\S]*auto_continue_configure[\s\S]*auto_continue_status/);
assert.match(widget, /class="btn continue-btn"[\s\S]*<path d="m5 7 5 5-5 5"\/><path d="m12 7 5 5-5 5"\/>/,
  'the fourth control must use the coherent double-chevron SVG');
assert.match(widget, /Shift\+clic en cualquier prompt también lo asigna a &gt;&gt;/,
  'quick prompts must be assignable to auto-continue');
assert.match(widget, /event\.shiftKey[\s\S]*requestConfigureAutoContinue\(cmd\.prompt\)/);
assert.match(widget, /const CONTROL_ICONS = Object\.freeze\([\s\S]*attach:[\s\S]*waiting:[\s\S]*queued:[\s\S]*error:/,
  'adjuntar debe conservar SVG Vesper en todos sus estados, nunca emojis del proveedor');
assert.match(widget, /\.btn\{[\s\S]*color:var\(--tone\)[\s\S]*\.continue-btn\[data-active=true\]\{[\s\S]*border-color:var\(--tone\)/,
  'los cuatro controles usan el tono de Vesper, incluido >> activo');
assert.doesNotMatch(widget, /attach-icon">📎/,
  'el icono inicial de adjuntar no debe depender de un emoji ajeno al tema');

// El estado de >> debe verse en Vesper: peek es lectura pura (no arranca watch)
// y revisa la clave del pane Y la de la conversación (bleed de la tab real).
assert.match(background,
  /if \(action === 'peek'\)[\s\S]*_vigiliaAutoContinue\.get\(convKey\)\?\.enabled === true[\s\S]*bleed: hit && hit !== key/,
  'peek must report >> across pane and conversation keys without side effects');
assert.match(background,
  /const bleedKey = String\(msg\.bleedKey[\s\S]*_vigiliaAutoContinue\.set\(bleedKey, \{ \.\.\.c, enabled: false/,
  'apagar >> desde el iframe debe poder apagar también la clave heredada de la tab');
const cloudCdp = fs.readFileSync('ui/components/shared/cloud-cdp.js', 'utf8');
assert.match(cloudCdp, /autoContinuePeekCdp[\s\S]*action: 'peek'/);
assert.match(cloudCdp, /autoContinueToggleCdp[\s\S]*action: 'toggle'[\s\S]*bleedKey/);
const aiChat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
assert.match(aiChat, /autoContinuePeekCdp\(provider, url, paneId/,
  'Vesper debe consultar el estado de >> de la sesión cloud activa');
assert.match(aiChat, /cloud-autocontinue-pill[\s\S]*onClick=\$\{alternarAutoContinue\}/,
  'debe mostrarse un indicador clic-para-apagar cuando >> está activo');
assert.match(aiChat, /autoContinue: !!autoContinuePorPane\[session\.paneId\]\?\.active/,
  'la pestaña del deck debe marcar las sesiones con >> activo');

// Un envío a un pane cloud debe armar el ejecutor agéntico (watcher cycleScoped)
// para que las tools que emita el proveedor en el iframe se ejecuten y su
// resultado vuelva por CDP. Sin esto el bloque de tool quedaba sin correr.
assert.match(background,
  /msg\.type === 'VESPER_CLOUD_ASK_CDP'[\s\S]*msg\.soloLeer !== true && msg\.internal !== true[\s\S]*_vigiliaStartCdpWatch\(\{[\s\S]*activation: 'generation_start', persistent: false,[\s\S]*ciclo: `cloud-ask-\$\{requestId\}`/,
  'cloud ask must arm a cycle-scoped tool watcher for the pane (skipped for soloLeer/internal)');

console.log('VIGILIA_AUTOCONTINUE_LOOP_OK');
