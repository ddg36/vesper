import assert from 'node:assert/strict';
import fs from 'node:fs';

// El RPC falso de Pi apunta SIEMPRE a un objetivo exacto: un pane
// assistant-cloud por paneId, o una tab por tabId — nunca por host/url.
// (Fase 2b: las tabs SÍ pueden ser backend, enrutadas por tabId vía cdp_deliver.)

const background = fs.readFileSync('extensions/aihub/background.js', 'utf8');
const shim = fs.readFileSync('src/llm/cloud_shim.py', 'utf8');
const bridge = fs.readFileSync('src/pi/bridge.py', 'utf8');
const ws = fs.readFileSync('ui/components/shared/ai-chat-ws.js', 'utf8');
const aiChat = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
const qwen = fs.readFileSync(
  'extensions/aihub/content-scripts/relay/providers/relay-qwen.js', 'utf8',
);

const rpcCase = background.slice(
  background.indexOf("case 'provider_rpc':"),
  background.indexOf("case 'debug_eval_background':"),
);
assert.ok(rpcCase.length > 500, 'provider_rpc command must exist');
assert.match(rpcCase, /surface:\s*'assistant-cloud'/);
assert.match(rpcCase, /endpoint\.mode !== 'embedded'/);
assert.match(rpcCase, /paneId/);
// provider_rpc SIGUE siendo sólo iframe: las tabs van por cdp_deliver.
assert.doesNotMatch(rpcCase, /params\.tabId|params\.targetId/,
  'provider_rpc must never accept a tab or raw CDP target');
assert.match(rpcCase, /VesperEndpointRegistry\.resolve/);
assert.match(rpcCase, /VesperCdpDeliver\.deliver/);

assert.doesNotMatch(shim, /Target\.createTarget|webSocketDebuggerUrl|Runtime\.evaluate|_abrir_tab|_asignar_tab/,
  'Python must not duplicate CDP or create provider tabs');
// El transporte se ramifica: provider_rpc (iframe) | cdp_deliver (tab por tabId).
assert.match(shim, /"provider_rpc"/);
assert.match(shim, /cmd = "cdp_deliver"/);
assert.match(shim, /ext_cmd\(\s*\n?\s*cmd,/);
assert.match(shim, /surface not in \("assistant-cloud", "tab"\)/);
assert.match(shim, /el RPC de una tab necesita el tabId exacto/);
assert.match(shim, /"chatgpt"[\s\S]*"gemini"[\s\S]*"claude"[\s\S]*"deepseek"/);
assert.match(shim, /"qwen"[\s\S]*"grok"[\s\S]*"perplexity"[\s\S]*"kimi"[\s\S]*"poe"/);

assert.match(bridge, /'::' in selector/);
assert.match(bridge, /bind_pi_session/);
assert.match(bridge, /cloud_endpoint/);
assert.match(bridge, /_surface not in \('assistant-cloud', 'tab'\)/);
assert.match(bridge, /tabId numérico exacto/);
assert.ok(
  bridge.indexOf('bind_pi_session') < bridge.indexOf("cmd = {'type': 'prompt'"),
  'the exact binding must be established before Pi starts the prompt',
);

assert.match(ws, /cloud_endpoint = null/);
assert.match(ws, /payload\.cloud_endpoint = cloud_endpoint/);
assert.match(aiChat, /aiChat_pi_cloud_bindings_v1/);
assert.match(aiChat, /aiChat_cloud_session_chats_v1/);

const resolver = aiChat.slice(
  aiChat.indexOf('const resolvePiCloudEndpoint'),
  aiChat.indexOf('const _deckActiveSession'),
);
assert.ok(resolver.length > 200, 'resolvePiCloudEndpoint slice must exist');
assert.match(resolver, /surface:\s*'assistant-cloud'/);
assert.match(resolver, /surface:\s*'tab'/);
assert.match(resolver, /tabId/);
// Nunca bindear un pane cuyo iframe quedó offline: se prueba 'estado' antes.
assert.match(resolver, /for \(const cand of preferidos\)[\s\S]*?'estado'[\s\S]*?if \(probe\?\.ok\) \{ legacy = cand; break; \}/,
  'el resolver legacy debe validar que el pane esté vivo antes de elegirlo');

// El registro de endpoints evita "Destino ambiguo" por superficies viejas.
const registry = fs.readFileSync('extensions/aihub/background/endpoint-registry.js', 'utf8');
assert.match(registry, /candidate\.paneId === endpoint\.paneId[\s\S]*candidate\.surfaceInstanceId !== endpoint\.surfaceInstanceId[\s\S]*offlineReason: 'surface_superseded'/,
  'un reload del sidepanel marca offline el endpoint viejo del mismo pane');
assert.match(registry, /const panes = new Set\(candidates\.map\(e => e\.paneId[\s\S]*if \(panes\.size > 1\)/,
  'resolve() sólo falla por ambigüedad si son panes distintos; mismo pane -> el más fresco');
// La identidad de una tab es su tabId numérico, jamás host/url.
const tabBranch = resolver.slice(resolver.indexOf('isExternalTab'), resolver.indexOf("surface: 'tab'") + 20);
assert.doesNotMatch(tabBranch, /session\.url|conversationKey|conversationUrl/);
assert.match(tabBranch, /Number\(session\.tabId\)/, 'tab identity = numeric tabId');

assert.match(qwen, /startNewConversation\(\)/);
assert.match(qwen, /newChat:\s*true/);

console.log('CLOUD_RPC_EXACT_TARGET_OK');
