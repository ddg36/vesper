import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = file => fs.readFileSync(file, 'utf8');
const aiChat = read('ui/modules/ai-chat/view/ai-chat.js');
const deck = read('ui/components/ai-chat/AuroraSessionDeck.js');
const css = read('ui/components/ai-chat/ai-chat.composer-cloud.css');
const slider = read('ui/components/aurora-slider.css');
const bridge = read('extensions/aihub/vesper-bridge.js');
const icons = read('ui/components/Icon.js');

assert.match(css, /cloud-panel\.mini iframe[\s\S]*width: 100%[\s\S]*height: 100%[\s\S]*transform: none[\s\S]*pointer-events: auto/,
  'modo mini normal debe ser 1:1 e interactivo');
assert.doesNotMatch(aiChat, /class="cloud-panel-shield"[\s\S]{0,180}setCloudExpanded\(true\)/,
  'AI Chat no debe poner un escudo zoom-in sobre el proveedor');
assert.match(css, /cloud-panel-shield[\s\S]*display: none !important[\s\S]*pointer-events: none !important/,
  'el shield legado no puede capturar puntero');
assert.match(aiChat, /aiChat_cloud_zoom_preview[\s\S]*false/,
  'zoom preview debe ser opt-in y arrancar apagado');
assert.match(deck, /vesper-session-deck__zoom[\s\S]*onZoomPreviewChange[\s\S]*zoomOut/,
  'zoom debe tener control propio junto al deck');
assert.match(slider, /vesper-session-deck__zoom/,
  'el control de zoom debe compartir el chrome del deck');
assert.match(icons, /zoomOut:/,
  'debe existir icono dedicado para zoom preview');
assert.match(aiChat, /interactive: !cloudZoomPreview[\s\S]*zoom: cloudZoomPreview \? 0\.2 : 1/,
  'el bridge debe recibir interacción directa por defecto y zoom sólo por opt-in');
assert.match(bridge, /__vesperZoomRequested[\s\S]*scale\(\$\{requestedZoom\}\)/,
  'el host real de extensión debe implementar el zoom opcional');
assert.match(bridge, /r\.width \/ requestedZoom[\s\S]*r\.height \/ requestedZoom/,
  'zoom preview debe ampliar el viewport interno antes de reducirlo');

console.log('AI_CHAT_DIRECT_IFRAME_INTERACTION_OK');
