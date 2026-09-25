import assert from 'node:assert/strict';
import fs from 'node:fs';

const aiChat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
const cloudTab = fs.readFileSync('ui/modules/llmcloud/view/llmcloud.js', 'utf8');
const bridge = fs.readFileSync('extensions/aihub/vesper-bridge.js', 'utf8');

assert.match(aiChat, /placement:\s*'above'/, 'IA local debe pedir un menú hacia arriba');
assert.match(aiChat, /if \(cloudMenu\)\s*\{\s*cerrarMenuCloud\(\)/,
  'el botón de proveedor debe alternar el menú abierto');
assert.match(aiChat, /document\.addEventListener\('pointerdown', onPointerDown\)/,
  'el menú debe cerrarse al hacer clic fuera');
assert.match(aiChat, /local-cloud-provider-menu/,
  'el menú local debe estar aislado del selector de la pestaña Cloud');
assert.match(aiChat, />▴<\/button>/,
  'el selector local debe indicar que se despliega hacia arriba');

assert.match(bridge, /placement = 'below'/,
  'el puente debe conservar hacia abajo como comportamiento predeterminado');
assert.match(bridge, /if \(placement === 'above'\)/,
  'el puente debe soportar el drop-up solicitado por IA local');
assert.match(bridge, /m\.style\.top = 'auto'[\s\S]*m\.style\.bottom =/,
  'el menú externo debe fijar su borde inferior por encima del botón');
assert.doesNotMatch(cloudTab, /placement:\s*'above'/,
  'la pestaña Cloud no debe heredar el posicionamiento de IA local');

console.log('ai-chat cloud provider drop-up assertions: OK');
