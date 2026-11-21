const INITIAL_RECONNECT_MS   = 1000;
const MAX_RECONNECT_MS       = 30000;
const MAX_RECONNECT_ATTEMPTS = 10;

function wsUrl() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = globalThis.AURORA_TOKEN?.() || '';
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  return `${protocol}//${location.hostname}:7779/ai-chat${query}`;
}

let _ws                = null;
let _handlers          = null;
let _lastSessionInfo   = null;
const _sessionInfoCbs = new Set();
let _widgets           = {};
let _widgetCb          = null;
const _widgetsByChat = new Map();
let _widgetChatId = null;
const _extensionUICbs = new Set();
let _pendingDialog     = null;
let _dialogCb          = null;
let _reconnectAttempts = 0;
let _reconnectTimer    = null;
let _intentionalClose  = false;
const PI_EVENT_TRACE_LIMIT = 300;
const _piEventTrace = [];

function _tracePiEvent(envelope) {
  const event = envelope?.event || {};
  const resultContent = Array.isArray(event?.result?.content)
    ? event.result.content.map(item => item?.type || typeof item)
    : [];
  _piEventTrace.push({
    at: Date.now(),
    protocolVersion: envelope?.protocolVersion,
    runtime: envelope?.runtime,
    seq: envelope?.seq,
    type: event.type,
    assistantEventType: event?.assistantMessageEvent?.type,
    toolCallId: event.toolCallId || event?.assistantMessageEvent?.toolCall?.id,
    toolName: event.toolName || event?.assistantMessageEvent?.toolCall?.name,
    isError: event.isError ?? event?.result?.isError,
    resultContent,
  });
  if (_piEventTrace.length > PI_EVENT_TRACE_LIMIT) {
    _piEventTrace.splice(0, _piEventTrace.length - PI_EVENT_TRACE_LIMIT);
  }
}

export function getPiEventTrace(limit = 100) {
  const safeLimit = Math.max(0, Math.min(Number(limit) || 0, PI_EVENT_TRACE_LIMIT));
  return _piEventTrace.slice(-safeLimit).map(item => ({ ...item, resultContent: [...item.resultContent] }));
}

export function clearPiEventTrace() {
  _piEventTrace.length = 0;
}

function _setOnline(online) {
  import('../../store.js').then(({ auroraOnline }) => { auroraOnline.value = online; });
}

export function onSessionInfo(cb) {
  if (typeof cb !== 'function') return () => {};
  _sessionInfoCbs.add(cb);
  if (_lastSessionInfo) cb(_lastSessionInfo);
  return () => { _sessionInfoCbs.delete(cb); };
}

function _emitSessionInfo(info) {
  for (const cb of [..._sessionInfoCbs]) {
    try { cb(info); } catch (error) { console.warn('onSessionInfo subscriber:', error); }
  }
}

export function onWidgetUpdate(cb) {
  _widgetCb = cb;
  cb(_widgets);
}

export function selectPiWidgetChat(chatId) {
  _widgetChatId = String(chatId);
  _widgets = _widgetsByChat.get(_widgetChatId) || {};
  _widgetCb?.(_widgets);
}

export function onExtensionUI(cb) {
  _extensionUICbs.add(cb);
  return () => _extensionUICbs.delete(cb);
}

export function onDialogRequest(cb) {
  _dialogCb = cb;
  cb(_pendingDialog);
  return () => { if (_dialogCb === cb) _dialogCb = null; };
}

export function respondDialog(id, value = null) {
  if (_ws?.readyState !== WebSocket.OPEN) return false;
  _ws.send(JSON.stringify({ type: 'dialog_response', id, value }));
  _pendingDialog = null;
  _dialogCb?.(null);
  return true;
}

function _scheduleReconnect() {
  if (_intentionalClose) return;
  if (_reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) { _setOnline(false); return; }
  const delay = Math.min(INITIAL_RECONNECT_MS * Math.pow(2, _reconnectAttempts), MAX_RECONNECT_MS);
  _reconnectAttempts++;
  _reconnectTimer = setTimeout(() => { _reconnectTimer = null; _connectInternal().catch(() => {}); }, delay);
}

function _connectInternal() {
  return new Promise((resolve, reject) => {
    if (_ws?.readyState === WebSocket.OPEN)       { resolve(_ws); return; }
    if (_ws?.readyState === WebSocket.CONNECTING) {
      const connecting = _ws;
      connecting.addEventListener('open',  () => resolve(connecting), { once: true });
      connecting.addEventListener('error', () => reject(new Error('conectando')), { once: true });
      connecting.addEventListener('close', () => reject(new Error('Pi cerró la conexión antes de abrirla')), { once: true });
      return;
    }
    const ws = new WebSocket(wsUrl());
    _ws = ws;
    ws.addEventListener('open', () => {
      _reconnectAttempts = 0;
      _intentionalClose  = false;
      _setOnline(true);
      resolve(ws);
    }, { once: true });
    ws.addEventListener('error', () => {
      if (_ws === ws) {
        _ws = null;
        const pending = _handlers;
        _handlers = null;
        pending?.reject?.(new Error('Falló la conexión con Pi'));
      }
      reject(new Error('AI local sin conexión'));
      _scheduleReconnect();
    }, { once: true });
    ws.addEventListener('close', () => {
      reject(new Error('Pi cerró la conexión'));
      if (_ws !== ws) return;
      _ws = null;
      const pending = _handlers;
      _handlers = null;
      pending?.reject?.(new Error('Se perdió la conexión con Pi; vuelve a cargar la sesión antes de continuar.'));
      _pendingDialog = null;
      _dialogCb?.(null);
      _setOnline(false);
      if (!_intentionalClose) _scheduleReconnect();
    });
    ws.addEventListener('message', ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'session_init' || msg.type === 'status') {
        _lastSessionInfo = {
          session_id:   msg.session_id,
          session_name: msg.session_name,
          session_path: msg.session_path,
          workspace:    msg.workspace,
          runtime:      msg.runtime,
          protocolVersion: msg.protocol_version,
          adapterVersion: msg.adapter_version,
          piVersion:    msg.pi_version,
          capabilities: msg.capabilities || [],
          piRuntime:    msg.pi_runtime || null,
          degraded:     Boolean(msg.degraded),
          error:        msg.error || '',
        };
        _emitSessionInfo(_lastSessionInfo);
      } else if (msg.type === 'pi_session_snapshot') {
        _lastSessionInfo = {
          ...(_lastSessionInfo || {}),
          session_id: msg.sessionId || '',
          session_name: msg.sessionName || _lastSessionInfo?.session_name || '',
          session_path: msg.sessionPath || '',
          degraded: false,
        };
        _emitSessionInfo(_lastSessionInfo);
      } else if (msg.type === 'pi_runtime_update') {
        _lastSessionInfo = {
          ...(_lastSessionInfo || {}),
          piRuntime: {
            ...(_lastSessionInfo?.piRuntime || {}),
            ...(msg.pi_runtime || {}),
          },
        };
        _emitSessionInfo(_lastSessionInfo);
      }
      if (msg.type === 'widget') {
        const chatKey = String(msg.chat_id);
        let widgets = _widgetsByChat.get(chatKey) || {};
        if (msg.lines) {
          widgets = { ...widgets, [msg.key]: { lines: msg.lines, placement: msg.placement } };
        } else {
          const { [msg.key]: _quitado, ...resto } = widgets;
          widgets = resto;
        }
        _widgetsByChat.set(chatKey, widgets);
        if (chatKey === _widgetChatId) {
          _widgets = widgets;
          _widgetCb?.(_widgets);
        }
      }
      if (msg.type === 'pi_extension_ui' && String(msg.chat_id) === _widgetChatId) {
        for (const cb of _extensionUICbs) cb(msg);
      }
      if (msg.type === 'dialog_request') {
        _pendingDialog = msg;
        _dialogCb?.(msg);
      }
      if (msg.type === 'dialog_closed' && _pendingDialog?.id === msg.id) {
        _pendingDialog = null;
        _dialogCb?.(null);
      }
      if (msg.type === 'pi_notification') {
        globalThis.Toast?.show?.(msg.message, msg.level || 'info');
      }
      _dispatch(msg);
    });
  });
}

export async function connectAIChat() {
  let timer;
  try {
    return await Promise.race([
      _connectInternal(),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Pi no abrió la conexión a tiempo')), 10000); }),
    ]);
  } finally { clearTimeout(timer); }
}

export function disconnectAIChat() {
  _intentionalClose = true;
  if (_reconnectTimer) { clearTimeout(_reconnectTimer); _reconnectTimer = null; }
  _reconnectAttempts = 0;
  _ws?.close();
  _ws = null;
  _handlers = null;
  _setOnline(false);
}

export function cancelarMensaje() {
  _ws?.send(JSON.stringify({ type: 'cancel' }));
  if (_handlers?._isBash) return;
  const h = _handlers;
  _handlers = null;
  h?.resolve?.();
}

export function cancelPiAuthentication() {
  // Keep the active request until Pi acknowledges cancellation and closes it.
  _ws?.send(JSON.stringify({ type: 'cancel' }));
}

export function getConnectionState() {
  return {
    connected:        _ws?.readyState === WebSocket.OPEN,
    connecting:       _ws?.readyState === WebSocket.CONNECTING,
    reconnectAttempt: _reconnectAttempts,
    maxAttempts:      MAX_RECONNECT_ATTEMPTS,
  };
}

export async function sendToAIChat({
  message, images, model, system = '', pure_system = false, chat_id = null, retry = null,
  cloud_endpoint = null,
  onPiEvent, onToken, onThinking, onToolCall, onToolResult, onToolProgress, onMessageStart, onMessageEnd,
  onAgentStart, onAgentEnd, onQueueUpdate, onSessionInfo, onThinkingLevel, onCompactionStart, onCompactionEnd,
  onSessionStats, onTurnContext, onSessionSnapshot, onHubAction, onConfirmRequest, onCommandResult
}) {
  const ws = await connectAIChat();
  return new Promise((resolve, reject) => {
    _handlers = {
      onPiEvent, onToken, onThinking, onToolCall, onToolResult, onToolProgress, onMessageStart, onMessageEnd,
      onAgentStart, onAgentEnd, onQueueUpdate, onSessionInfo, onThinkingLevel, onCompactionStart, onCompactionEnd,
      onSessionStats, onTurnContext, onSessionSnapshot, onHubAction, onConfirmRequest, onCommandResult, resolve, reject,
      _piNativeSeen: false,
      _isBash: typeof message === 'string' && message.startsWith('!'),
      _commandTasks: [],
    };
    const payload = { type: 'chat', message, model, system, pure_system, chat_id };
    if (retry) payload.retry = retry;
    if (cloud_endpoint) payload.cloud_endpoint = cloud_endpoint;
    if (images && images.length > 0) {
      payload.message = [
        { type: 'text', text: message },
        ...images.map(img => ({ type: 'image_url', image_url: { url: img } })),
      ];
    }
    ws.send(JSON.stringify(payload));
  });
}

export function confirmTool(approved) {
  _ws?.send(JSON.stringify({ type: 'confirm', approved }));
}

export function enviarSteer(message, chat_id, images = [], operation = 'steer') {
  const contenido = images?.length
    ? [
        { type: 'text', text: message },
        ...images.map(img => ({ type: 'image_url', image_url: { url: img } })),
      ]
    : message;
  return sessionRequest('queue_command', 'queue_result', { operation, message: contenido, chat_id });
}

export function clearPiQueue(chat_id) {
  return sessionRequest('queue_command', 'queue_result', { operation: 'clear_queue', chat_id });
}

// Match Pi's Escape action: dequeue before abort, returning pending text to
// the caller. Shell runs have their own abort path and no message queue.
export async function interruptPiWithQueue(chat_id) {
  const interrupted = _handlers;
  if (_handlers?._isBash) {
    cancelarMensaje();
    return { data: { steering: [], followUp: [] } };
  }
  try {
    return await clearPiQueue(chat_id);
  } finally {
    if (_handlers === interrupted) cancelarMensaje();
  }
}

export function fetchPiInterface() {
  return sessionRequest('pi_interface', 'pi_interface', {});
}

export function resetAIChatSession() {
  _ws?.send(JSON.stringify({ type: 'reset' }));
}

export async function refreshPiStatus(chatId = null) {
  const ws = await connectAIChat();
  ws.send(JSON.stringify({ type: 'status', chat_id: chatId }));
}

let _sessionRequestSeq = 0;
async function sessionRequest(type, responseType, payload) {
  const ws = await connectAIChat();
  const id = `session:${++_sessionRequestSeq}`;
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); ws.removeEventListener('message', handler); };
    const handler = ev => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type !== responseType || msg.id !== id) return;
      cleanup();
      if (msg.ok === false) reject(new Error(msg.error || 'Pi no pudo completar la operación'));
      else resolve(msg);
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('Pi no respondió a tiempo')); }, 30000);
    ws.addEventListener('message', handler);
    ws.send(JSON.stringify({ type, id, ...payload }));
  });
}

export function linkSession(chat_id, session_path) {
  return sessionRequest('link_session', 'session_linked', { chat_id, session_path });
}

export function fetchPiHistory(chat_id) {
  return sessionRequest('session_history', 'session_history', { chat_id });
}

export function fetchModels() {
  return new Promise(async resolve => {
    try {
      const ws = await connectAIChat();
      const handler = ev => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'models') { ws.removeEventListener('message', handler); resolve(msg.models || []); }
        } catch {}
      };
      ws.addEventListener('message', handler);
      ws.send(JSON.stringify({ type: 'models' }));
      setTimeout(() => { ws.removeEventListener('message', handler); resolve([]); }, 4000);
    } catch { resolve([]); }
  });
}

export function cycleModel(chat_id = null, direction = 'forward') {
  return new Promise(async resolve => {
    try {
      const ws = await connectAIChat();
      const handler = ev => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'model_cycled') { ws.removeEventListener('message', handler); resolve(msg.model || null); }
          else if (msg.type === 'cycle_model_error') { ws.removeEventListener('message', handler); resolve(null); }
        } catch {}
      };
      ws.addEventListener('message', handler);
      ws.send(JSON.stringify({ type: 'cycle_model', chat_id, direction }));
      setTimeout(() => { ws.removeEventListener('message', handler); resolve(null); }, 8000);
    } catch { resolve(null); }
  });
}

export function fetchCommands() {
  return new Promise(async resolve => {
    try {
      const ws = await connectAIChat();
      const handler = ev => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'commands') { ws.removeEventListener('message', handler); resolve(msg.commands || []); }
        } catch {}
      };
      ws.addEventListener('message', handler);
      ws.send(JSON.stringify({ type: 'commands' }));
      setTimeout(() => { ws.removeEventListener('message', handler); resolve([]); }, 4000);
    } catch { resolve([]); }
  });
}

export function auditPiSession(chatId) {
  return new Promise(async resolve => {
    try {
      const ws = await connectAIChat();
      const handler = ev => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type !== 'pi_session_audit') return;
          ws.removeEventListener('message', handler);
          resolve(msg);
        } catch {}
      };
      ws.addEventListener('message', handler);
      ws.send(JSON.stringify({ type: 'session_audit', chat_id: chatId }));
      setTimeout(() => { ws.removeEventListener('message', handler); resolve({ ok: false, error: 'timeout' }); }, 30000);
    } catch (error) { resolve({ ok: false, error: String(error?.message || error) }); }
  });
}

function _dispatch(msg) {
  if (msg.type === 'pi_event') _tracePiEvent(msg);
  if (!_handlers) return;
  const {
    onPiEvent, onToken, onThinking, onToolCall, onToolResult, onToolProgress, onMessageStart, onMessageEnd,
    onAgentStart, onAgentEnd, onQueueUpdate, onSessionInfo, onThinkingLevel, onCompactionStart, onCompactionEnd,
    onSessionStats, onTurnContext, onSessionSnapshot, onHubAction, onConfirmRequest, onCommandResult, resolve, reject
  } = _handlers;
  switch (msg.type) {
    case 'pi_event':
      _handlers._piNativeSeen = true;
      onPiEvent?.(msg.event, msg);
      break;
    case 'command_result': {
      const task = Promise.resolve().then(() => onCommandResult?.(msg.command, msg.interactive, msg.data));
      _handlers._commandTasks.push(task);
      task.catch(() => {}); // done entrega el error al llamador.
      break;
    }
    case 'token':          if (!_handlers._piNativeSeen) onToken?.(msg.content); break;
    case 'thinking':       if (!_handlers._piNativeSeen) onThinking?.(msg.content); break;
    case 'tool_call':      if (!_handlers._piNativeSeen) onToolCall?.(msg.name, msg.args, msg.risk); break;
    case 'tool_result':    if (!_handlers._piNativeSeen) onToolResult?.(msg.name, msg.output, msg.is_error); break;
    case 'tool_progress':  if (!_handlers._piNativeSeen) onToolProgress?.(msg.name, msg.partial); break;
    case 'message_start':  onMessageStart?.(msg.role); break;
    case 'message_end':    onMessageEnd?.(msg.role, msg.stop_reason, msg.usage, msg.tokens_per_sec); break;
    case 'agent_start':    onAgentStart?.(); break;
    case 'agent_end':      onAgentEnd?.(); break;
    case 'queue_update':   onQueueUpdate?.(msg.steering || [], msg.follow_up || []); break;
    case 'session_info':   onSessionInfo?.(msg.session_id, msg.session_name); break;
    case 'thinking_level': onThinkingLevel?.(msg.level); break;
    case 'compaction_start': onCompactionStart?.(msg.reason); break;
    case 'compaction_end':   onCompactionEnd?.(msg.reason, {
      aborted: msg.aborted, error: msg.error, tokensBefore: msg.tokens_before,
      tokensAfter: msg.tokens_after, summary: msg.summary,
    }); break;
    case 'session_stats':  onSessionStats?.(msg.stats || {}); break;
    case 'pi_turn_context': onTurnContext?.(msg); break;
    case 'pi_session_snapshot': onSessionSnapshot?.(msg); break;
    case 'hub_action_request':
      if (onHubAction) {
        onHubAction(msg.name, msg.args || {}, (output, imageB64) => {
          _ws?.send(JSON.stringify({ type: 'hub_action_result', output, image: imageB64 || null }));
        });
      } else {
        _ws?.send(JSON.stringify({ type: 'hub_action_result', output: 'Error: hub no disponible' }));
      }
      break;
    case 'confirm_request': onConfirmRequest?.(msg.name, msg.command, msg.risk, confirmTool); break;
    case 'done': {
      const tasks = _handlers._commandTasks;
      _handlers = null;
      Promise.all(tasks).then(() => resolve(), reject);
      break;
    }
    case 'error': _handlers = null; reject(new Error(msg.message)); break;
  }
}
