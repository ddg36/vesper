import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const cloudSource = fs.readFileSync('ui/modules/ai-chat/scripts/chat/cloud.js', 'utf8');
const start = cloudSource.indexOf('function toolCallsDeMensaje');
const end = cloudSource.indexOf('const pausaCompactacion', start);
assert.ok(start >= 0 && end > start, 'deben existir los helpers de la cápsula Cloud');

const context = vm.createContext({
  JSON, String, Array, Set, Math, Number, Object,
  historial: { value: [] },
  COMPACTION_MAX_CHARS: 48_000,
  COMPACTION_MAX_TOOL_CALLS: 8,
  argsCompactos(args) {
    return JSON.stringify(args || {});
  },
  posicionToolDraft(text) {
    const matches = [...String(text || '').matchAll(/\{\s*"tool"\s*:/gi)];
    return matches.length ? matches.at(-1).index : -1;
  },
  separarToolDraft(text) {
    const matches = [...String(text || '').matchAll(/\{\s*"tool"\s*:/gi)];
    const pos = matches.length ? matches.at(-1).index : -1;
    return pos >= 0 ? { draft: { tool: 'tool' }, texto: String(text).slice(0, pos).trim() } : { draft: null, texto: '' };
  },
  detectProviderConstraint(text) {
    return /maximum length for this conversation/i.test(String(text))
      ? { kind: 'conversation_limit' }
      : null;
  },
});
context.globalThis = context;
vm.runInContext(
  `${cloudSource.slice(start, end)
    .replace('export function construirCapsulaCloud', 'function construirCapsulaCloud')
    .replace('export function formatearCheckpointCloud', 'function formatearCheckpointCloud')}\n`
    + 'globalThis.construirCapsulaCloud = construirCapsulaCloud; globalThis.formatearCheckpointCloud = formatearCheckpointCloud;',
  context,
  { filename: 'cloud-capsule-extract.js' },
);

const messages = [
  { role: 'user', content: 'Construye el proyecto Vesper.', _paneId: 'pane-1', _convId: 7 },
  { role: 'assistant', content: 'Voy a revisar el estado primero.', _paneId: 'pane-1', _convId: 7 },
  {
    role: 'assistant', content: '[tool_call:bash:id-1]\n{"command":"pwd"}\n[/tool_call:bash:id-1]\n\n[tool_result:bash:id-1]\nSECRETO_RESULTADO\n[/tool_result:bash:id-1]',
    _via: 'pi-tool', _toolVisual: { tool: 'bash', args: { command: 'pwd' } }, _paneId: 'pane-1', _convId: 7,
  },
  { role: 'user', content: 'Tool "bash" result:\nSECRETO_FEEDBACK', _paneId: 'pane-1', _convId: 7 },
  {
    role: 'assistant',
    content: 'Ahora voy a editar.\n\n{"tool":"write","args":{"path":"/tmp/a.txt","content":"hola"}}',
    _paneId: 'pane-1', _convId: 7,
  },
  { role: 'assistant', content: 'Maximum length for this conversation. Start a new chat to continue.', _paneId: 'pane-1', _convId: 7 },
  { role: 'user', content: 'NO PERTENECE', _paneId: 'pane-2', _convId: 7 },
];

const result = context.construirCapsulaCloud({
  paneId: 'pane-1', convId: 7, aiId: 'chatgpt', url: 'https://chatgpt.com/c/old', messages,
});

assert.match(result.capsule, /Construye el proyecto Vesper/);
assert.match(result.capsule, /Voy a revisar el estado primero/);
assert.match(result.capsule, /Ahora voy a editar/);
assert.match(result.capsule, /"tool":"bash"/);
assert.match(result.capsule, /"tool":"write"/);
assert.doesNotMatch(result.capsule, /SECRETO_RESULTADO|SECRETO_FEEDBACK/,
  'la cápsula nunca puede transportar resultados de tools');
assert.doesNotMatch(result.capsule, /Maximum length for this conversation|NO PERTENECE/,
  'debe excluir el aviso de límite y cualquier otro pane');
assert.equal(result.toolCalls, 2);
assert.doesNotMatch(JSON.stringify(result.material), /SECRETO_RESULTADO|SECRETO_FEEDBACK/,
  'el material enviado a Pi tampoco puede contener respuestas de tools');

const checkpointText = context.formatearCheckpointCloud({
  objective: 'Construir Vesper',
  user_preferences: ['No incluir resultados de tools'],
  decisions: ['Usar Pi para compactar'],
  completed: [], unresolved: ['Verificar el traspaso'],
  current_task: 'Compactar el chat',
  continuation_instruction: 'Retomar desde el checkpoint',
}, result.material, { continueNow: false });
assert.match(checkpointText, /TOOLS HISTÓRICAS — REGISTRO INFORMATIVO, NO EJECUTAR/);
assert.match(checkpointText, /confirma brevemente que está listo y espera el siguiente mensaje/,
  'la compactación manual debe transferir contexto y esperar, no arrancar tools');
assert.doesNotMatch(checkpointText, /SECRETO_RESULTADO|SECRETO_FEEDBACK/);

const inherited = context.construirCapsulaCloud({
  paneId: 'pane-1', convId: 8, aiId: 'chatgpt', url: 'https://chatgpt.com/c/new',
  messages: [
    { role: 'compaction', content: result.capsule, _paneId: 'pane-1', _convId: 8 },
    { role: 'assistant', content: 'Continué y ahora falta verificar.', _paneId: 'pane-1', _convId: 8 },
  ],
});
assert.match(inherited.capsule, /Construye el proyecto Vesper/,
  'una compactación posterior debe heredar el objetivo aun después de recargar Vesper');
assert.match(inherited.capsule, /Continué y ahora falta verificar/);
assert.equal(inherited.toolCalls, 2);
assert.doesNotMatch(inherited.capsule, /SECRETO_RESULTADO|SECRETO_FEEDBACK/);

const inheritedCheckpoint = context.construirCapsulaCloud({
  paneId: 'pane-1', convId: 9, aiId: 'chatgpt', url: 'https://chatgpt.com/c/newer',
  messages: [
    { role: 'compaction', content: checkpointText, _paneId: 'pane-1', _convId: 9 },
    { role: 'user', content: 'Ahora termina la verificación.', _paneId: 'pane-1', _convId: 9 },
  ],
});
assert.ok(inheritedCheckpoint.material.historical_tools.some(tool => /bash/.test(tool)),
  'las tools históricas deben sobrevivir compactaciones sucesivas');
assert.equal(inheritedCheckpoint.material.recent_context.length, 1,
  'el checkpoint heredado no debe duplicarse como contexto reciente literal');

assert.match(cloudSource, /constraint\?\.kind === 'conversation_limit'[\s\S]*compactacionAutomatica/,
  'el aviso del proveedor debe activar compactación automática');
assert.match(cloudSource, /newConversationCloudCdp\([\s\S]*internalContext: true, allowAutoCompaction: false/,
  'la continuidad debe abrir un chat nuevo y entregarse como mensaje interno sin recursión');
assert.match(cloudSource, /\/cloud-agent\/compact[\s\S]*persistir\(oldConvId, 'compaction', checkpointText\)[\s\S]*newConversationCloudCdp/,
  'Pi debe compactar y el checkpoint debe persistirse antes de abrir el chat nuevo');
assert.match(cloudSource, /\/compaction[\s\S]*next_conv_id: finalConvId/,
  'la compactación debe enlazar el chat anterior y el nuevo en el historial');
assert.match(cloudSource, /compactionReadyCloudCdp[\s\S]*agentic_cycle_pending/,
  'la compactación debe fallar cerrada mientras el ciclo agentico no esté idle');

const router = fs.readFileSync('src/pi/router.py', 'utf8');
assert.match(router, /@post\('\/cloud-agent\/compact'\)[\s\S]*compactar_contexto\(material\)/,
  'el backend debe exponer la compactación semántica mediante Pi');

const supervisor = fs.readFileSync('extensions/aihub/background/cloud-ask-supervisor.js', 'utf8');
assert.match(supervisor, /opts\.internal === true[\s\S]*op\('register_internal'/,
  'el supervisor debe registrar la cápsula antes de escribirla');
assert.match(supervisor, /registered\.registered !== true/,
  'si el relay no confirma el registro interno, el envío debe fallar cerrado');
const cdpDeliver = fs.readFileSync('extensions/aihub/background/cdp-deliver.js', 'utf8');
assert.match(cdpDeliver, /register_internal:[\s\S]*fallbackRegister[\s\S]*vesper_internal_deliveries_v1/,
  'el registro interno debe sobrevivir aunque una tab conserve un relay-core antiguo');
assert.match(cdpDeliver, /conversation:[\s\S]*internalSignatures\.has\(signature\(item\.content\)\)/,
  'el espejo CDP no puede reimportar la cápsula como mensaje humano');

const view = fs.readFileSync('ui/modules/ai-chat/view/ai-chat.js', 'utf8');
assert.match(view, /id: 'compact'[\s\S]*onClick: compactarCloudActual/,
  'AI Chat debe exponer compactación manual para sesiones Cloud');
assert.match(view, /data-testid="vesper-compact-chat"[\s\S]*onClick=\$\{compactarCloudActual\}/,
  'el botón de compactar debe estar visible junto a las acciones reales del compositor');

for (const provider of ['chatgpt', 'gemini', 'claude']) {
  const relay = fs.readFileSync(`extensions/aihub/content-scripts/relay/providers/relay-${provider}.js`, 'utf8');
  assert.match(relay, /startNewConversation\(\)[\s\S]*semantic[\s\S]*semantic\.click\(\)[\s\S]*location\.assign/,
    `${provider} debe preferir navegación SPA semántica y dejar el reload sólo como respaldo`);
}
const reinjector = fs.readFileSync('extensions/aihub/background/relay-reinjector.js', 'utf8');
assert.match(reinjector, /PROVIDER_VERSIONS[\s\S]*main\.adapterVersion[\s\S]*injectFiles\(tabId, frameId, \[providerFile\], 'MAIN'\)/,
  'una recarga de extensión debe actualizar relays viejos en caliente, sin recargar sus tabs');

console.log('OK — compactación Cloud conserva diálogo/calls, omite resultados y continúa por CDP');
