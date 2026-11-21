import assert from 'node:assert/strict';
import fs from 'node:fs';

const aiChat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
const cloudCdp = fs.readFileSync('ui/components/shared/cloud-cdp.js', 'utf8');
const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');

const resolver = aiChat.slice(
  aiChat.indexOf('const resolvePiCloudEndpoint'),
  aiChat.indexOf('const _deckActiveSession'),
);

assert.match(resolver, /async \(chatId = null, deckSession = null, \{ createMissing \} = \{\}\)/,
  'la resolución RPC debe poder esperar el montaje del iframe');
assert.match(resolver, /createMissing\(provider, \{ activate: true \}\)/,
  'un modelo aurora::provider sin sesión debe crear su iframe automáticamente');
assert.match(resolver, /autoProvisionCloudRef\.current\.get\(provider\)/,
  'dos resoluciones del mismo envío deben reutilizar el iframe recién creado');
assert.match(resolver, /while \(Date\.now\(\) < deadline\)[\s\S]*cdpOp\([\s\S]*'estado'/,
  'el primer prompt debe esperar a que el relay del iframe esté listo');
assert.doesNotMatch(resolver, /RPC necesita una sesión embebida del mismo proveedor/,
  'el usuario no debe crear manualmente una sesión para usar el RPC falso');

assert.match(aiChat, /await resolvePiCloudEndpoint\(chatActualId\.value,[\s\S]{0,160}createMissing: crearCloudSession/,
  'el envío normal debe autorizar el aprovisionamiento automático');
assert.match(aiChat, /await resolvePiCloudEndpoint\(session\.chatId, null, \{ createMissing: crearCloudSession \}\)/,
  'Duo debe compartir el mismo aprovisionamiento automático');
assert.match(cloudCdp, /surfaceInstanceId = ''/);
assert.match(cloudCdp, /paneId, tabId, surfaceInstanceId/,
  'el sondeo no debe cruzarse con otro sidepanel o newtab');
assert.match(background, /surfaceInstanceId: String\(msg\.surfaceInstanceId \|\| ''\)/,
  'background debe conservar la identidad de la superficie al resolver el iframe');

console.log('CLOUD_RPC_AUTO_PROVISION_OK');
