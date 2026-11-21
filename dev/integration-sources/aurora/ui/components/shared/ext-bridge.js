
let _reqId = 0;
const _pending = new Map();

// La extensión (aurora-bridge.js) dibuja algunos popups (el selector de LLM)
// en su propio documento, fuera del alcance de nuestro CSS — no puede leer
// nuestras variables --aurora-* de otro origen. Le mandamos los valores ya
// resueltos (getComputedStyle) para que use la paleta real del tema activo
// en vez de una paleta propia adivinada a mano.
export function leerTokensAurora() {
  const cs = getComputedStyle(document.documentElement);
  const get = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
  return {
    surface: get('--aurora-surface', '#0d0f12'),
    border: get('--aurora-border', 'rgba(255,255,255,.085)'),
    divider: get('--aurora-divider', 'rgba(255,255,255,.065)'),
    accent: get('--aurora-accent', '#a78bfa'),
    accentGlow: get('--aurora-edge-glow', 'rgba(167,139,250,.16)'),
    text: get('--aurora-text', '#f2f4f7'),
    textMuted: get('--aurora-text-muted', '#a1a8b3'),
    hover: get('--aurora-surface-hover', 'rgba(255,255,255,.055)'),
    shadow: get('--aurora-shadow-lg', '0 28px 72px rgba(0,0,0,.48)'),
    radiusLg: get('--aurora-radius-lg', '14px'),
    radiusMd: get('--aurora-radius-md', '10px'),
    radiusSm: get('--aurora-radius-sm', '6px'),
    space1: get('--aurora-space-1', '4px'),
    space2: get('--aurora-space-2', '8px'),
    space3: get('--aurora-space-3', '12px'),
    fontSans: get('--aurora-font-sans', 'Inter, ui-sans-serif, system-ui, -apple-system, sans-serif'),
    fontSm: get('--aurora-font-sm', '12px'),
    duration: get('--aurora-duration-fast', '120ms'),
    ease: get('--aurora-ease', 'cubic-bezier(.2,.8,.2,1)'),
  };
}

export function bgRequest(payload, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const id = ++_reqId;
    const timer = setTimeout(() => {
      _pending.delete(id);
      reject(new Error('ext-bridge timeout'));
    }, Math.max(1000, Number(timeoutMs) || 20000));
    _pending.set(id, { resolve, reject, timer });
    window.parent.postMessage({ type: 'AURORA_BG_REQUEST', id, payload }, '*');
  });
}

function handleMessage(e) {
  if (e.data?.type === 'AURORA_BROWSER_TABS_CHANGED') {
    window.dispatchEvent(new CustomEvent('aurora:browser-tabs-changed', { detail: e.data.data || {} }));
    return;
  }
  if (e.data?.type === 'AURORA_CLOUD_CDP_PROGRESS') {
    window.dispatchEvent(new CustomEvent('aurora:cloud-cdp-progress', { detail: e.data }));
    return;
  }
  if (e.data?.type === 'AURORA_AGENTIC_PROGRESS') {
    const message = e.data;
    const phase = String(message.phase || 'captured');
    const status = ['error', 'cancelled'].includes(phase) ? 'error'
      : phase === 'blocked' ? 'waiting'
      : ['completed', 'delivered'].includes(phase) ? 'success'
      : phase === 'restoring' ? 'ready'
      : phase === 'captured' ? 'preparing' : 'running';
    const elapsed = Number(message.elapsedMs || 0);
    const phaseLabel = {
      captured: 'Solicitud detectada', executing: 'Ejecutando',
      completed: 'Ejecución terminada', delivering: 'Enviando al chat',
      submitted: 'Esperando al modelo', restoring: 'Restaurando tu borrador',
      multipart_waiting: `Parte ${message.detail?.parte || '?'} de ${message.detail?.total || '?'} · esperando`,
      blocked: 'Esperando: hay adjuntos', cancelled: 'Solicitud cancelada',
      delivered: 'Resultado entregado', error: 'La herramienta falló',
    }[phase] || phase;
    const args = message.args && typeof message.args === 'object' ? message.args : {};
    const requestId = String(message.requestId || `unknown-${Date.now()}`);
    window.dispatchEvent(new CustomEvent('aurora:tool-visual', { detail: {
      id: `relay-progress:${requestId}`,
      correlationId: `relay-progress:${requestId}`,
      requestId, tool: message.toolName || 'tool', args,
      command: args.command || args.cmd || '', path: args.path || '',
      status, phase, paneId: message.origin?.paneId || null,
      origin: message.origin || {},
      summary: `${phaseLabel}${elapsed ? ` · ${(elapsed / 1000).toFixed(elapsed >= 10000 ? 0 : 1)} s` : ''}`,
      // 'delivered' trae update='cdp' (el canal), no la salida — no pisar el
      // output real que vino en 'completed'/'error'.
      output: ['completed', 'error'].includes(phase)
        ? String(message.update || '').slice(0, 900) : '',
      ts: Number(message.ts || Date.now()),
    } }));
    window.dispatchEvent(new CustomEvent('aurora:agentic-progress', { detail: {
      ...message,
      requestId,
      paneId: message.origin?.paneId || e.data.__llmPane || null,
      phase,
    } }));
    return;
  }

  if (e.data?.type === 'AURORA_EXT_HELLO') {
    const setter = globalThis.__aurora_setExtContext;
    if (setter) {
      setter({
        id:         e.data.extensionId || 'unknown',
        extensions: e.data.extensions  || [],
        caps:       e.data.caps        || [],
        surface:    e.data.surface     || null,
        surfaceInstanceId: e.data.surfaceInstanceId || null,
        windowId: Number.isInteger(e.data.windowId) ? e.data.windowId : null,
        browserInstanceId: e.data.browserInstanceId || null,
      });
    }
    try { window.parent.postMessage({ type: 'AURORA_EXT_ACK' }, '*'); } catch (_) {}
    return;
  }

  if (e.data?.type === 'AURORA_BG_RESPONSE') {
    const entry = _pending.get(e.data.id);
    if (!entry) return;
    clearTimeout(entry.timer);
    _pending.delete(e.data.id);
    entry.resolve(e.data.result);
  }
}

export function initExtBridge() {
  window.addEventListener('message', handleMessage);
  const queue = globalThis.__aurora_ext_hello_queue || [];
  for (const e of queue) handleMessage(e);
  globalThis.__aurora_ext_hello_queue = [];
}
