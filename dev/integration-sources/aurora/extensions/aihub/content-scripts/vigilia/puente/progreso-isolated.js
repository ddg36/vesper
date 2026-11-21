(() => {
  'use strict';

  // Control visual único, arriba-centro: fusiona lo que antes eran dos
  // elementos separados (actuando-isolated.js con el Stop de turno, y esta
  // tarjeta grande con la fase de la tool). Ahora es una sola píldora de 4
  // segmentos fijos -- aurora | fase | tiempo | stop -- que nunca cambia de
  // lugar ni de forma; solo el ícono de fase y el texto del tiempo cambian
  // según lo que esté pasando. Deliberadamente barata: sin blur, sin
  // MutationObserver, sin escaneo de animaciones del proveedor. El estado
  // llega desde background y no participa en la detección/lectura/entrega
  // de tools.
  const BUILD = '2026-09-13.2-stop-lease';
  if (globalThis.__auroraCircuitoDisparado) return;
  if (document.documentElement?.dataset?.auroraAddonProgreso === '0') return;
  const anterior = globalThis.__auroraVigiliaProgress;
  if (anterior?.build === BUILD) return;
  try { anterior?.dispose?.(); } catch (_) {}

  const HOST_ID = 'aurora-vigilia-progress-host';
  const OWNER_DATASET = 'auroraProgressOwner';
  const instanceToken = `${BUILD}:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
  const DEFAULT_ACCENT = '#a78bfa';
  const HIDE_MS = Object.freeze({
    countdown: 1500, delivered: 3500, error: 9000, cancelled: 5000,
  });
  // Cada fase real del ciclo agentico mapea a una de 5 familias de ícono.
  // 'waiting' cubre todo lo que es "todavía no hay nada corriendo activamente":
  // detectado, esperando al modelo, restaurando borrador, esperando parte
  // siguiente o esperando intervención humana -- visualmente el mismo pulso
  // tipo radar que "Capturando" (el turno recién arrancado es, ni más ni
  // menos, el primer momento de esa espera).
  const ICON_FAMILY = Object.freeze({
    countdown: 'waiting', captured: 'waiting', submitted: 'waiting',
    restoring: 'waiting', multipart_waiting: 'waiting', blocked: 'waiting',
    executing: 'busy', completed: 'busy',
    delivering: 'sending',
    delivered: 'done',
    error: 'failed', cancelled: 'failed',
  });
  const LABELS = Object.freeze({
    countdown: 'Ejecuta en', captured: 'Solicitud detectada',
    executing: 'Ejecutando herramienta', completed: 'Ejecución terminada',
    delivering: 'Enviando resultado', submitted: 'Esperando al modelo',
    restoring: 'Restaurando tu borrador', multipart_waiting: 'Esperando siguiente parte',
    blocked: 'Esperando intervención', delivered: 'Resultado entregado',
    error: 'La herramienta falló', cancelled: 'Ejecución cancelada',
  });
  const TONES = Object.freeze({
    countdown: '#fbbf24',
    captured: '#a78bfa', executing: '#fbbf24', completed: '#34d399',
    delivering: '#60a5fa', submitted: '#c084fc', restoring: '#a78bfa',
    multipart_waiting: '#fb923c', blocked: '#fb923c', delivered: '#34d399',
    error: '#f87171', cancelled: '#f87171',
  });
  const CAPTURING_LABEL = 'Aurora capturando este turno';

  const runs = new Map();
  const timers = new Map();
  let host = null;
  let shadow = null;
  let disposed = false;
  let accent = DEFAULT_ACCENT;
  let stopBusy = false;
  let turnIndicatorActive = false;
  let turnIndicatorLabel = CAPTURING_LABEL;
  let turnStartedAtMs = 0;
  let tickTimer = null;
  const STALE_EXECUTION_MS = 16 * 60 * 1000;
  const STALE_GRACE_MS = 5000;
  const staleStopSent = new Set();

  function clearTimer(id) {
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
  }

  function ensureHost() {
    if (host?.isConnected && shadow) return true;
    document.getElementById(HOST_ID)?.remove();
    if (!document.documentElement) return false;
    host = document.createElement('div');
    host.id = HOST_ID;
    host.dataset.auroraProgressOwner = instanceToken;
    host.dataset.auroraPresentation = 'attachment';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;contain:layout style paint;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>
      :host{all:initial}
      .frame{position:fixed;left:50%;top:max(10px,env(safe-area-inset-top,0px));transform:translateX(-50%);
        opacity:0;pointer-events:none;transition:opacity 120ms ease}
      .frame.on{opacity:1;pointer-events:auto}
      .control{box-sizing:border-box;display:flex;align-items:center;gap:0;padding:6px 8px;height:32px;
        max-width:min(420px,calc(100vw - 24px));
        border:1px solid color-mix(in srgb,var(--tone) 34%,#25222d);border-radius:9px;
        background:#100f14;color:#e9e5ef;font:600 11px/1.2 ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;
        box-shadow:0 6px 18px rgba(0,0,0,.4);transition:border-color 220ms ease}
      .seg{display:flex;align-items:center;justify-content:center;flex:0 0 auto}
      .seg+.seg{margin-left:9px;padding-left:9px;border-left:1px solid #2c2933}
      .aurora{width:15px;height:15px;color:var(--tone)}
      .aurora svg{display:block;overflow:visible}
      .phase{width:15px;height:15px;color:var(--tone)}
      .phase svg{display:block;overflow:visible}
      .time{font-family:ui-monospace,"SF Mono","Cascadia Code",Consolas,monospace;font-variant-numeric:tabular-nums;
        color:#cfc9d8;font-weight:600;letter-spacing:.01em;white-space:nowrap;min-width:2ch;max-width:15ch;
        overflow:hidden;text-overflow:ellipsis}
      .stop{height:26px;width:26px;flex:0 0 auto;display:flex;align-items:center;justify-content:center;
        border:1px solid color-mix(in srgb,var(--tone) 42%,#302b39);border-radius:6px;
        background:#18151d;color:#f3eef8;cursor:pointer;line-height:1;padding:0;overflow:hidden;
        transition:width 140ms ease,background 140ms ease,border-color 140ms ease,color 140ms ease}
      .stop svg{flex:0 0 auto;display:block}
      .stop .txt{font:650 10px/1 ui-sans-serif,system-ui,-apple-system,sans-serif;white-space:nowrap;
        max-width:0;opacity:0;transition:max-width 140ms ease,opacity 100ms ease,margin 140ms ease}
      .stop:hover,.stop:focus-visible{width:auto;padding:0 10px;border-color:var(--tone);background:#1c1822;color:var(--tone)}
      .stop:hover .txt,.stop:focus-visible .txt{max-width:60px;opacity:1;margin-left:5px}
      .stop:active{transform:scale(.96)}
      .stop:disabled{opacity:.55;cursor:default}
      .stop.stop-failed{border-color:#f87171;color:#f87171}
      .sr-only{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;
        clip:rect(0,0,0,0);white-space:nowrap;border:0}

      /* Ícono de fase: familia 'busy' (procesando) y 'waiting' (capturando/
         esperando) pueden durar lo que tarde la tool -- animación en loop,
         permitida acá (a diferencia del viejo actuando-isolated.js) siempre
         que respete prefers-reduced-motion. 'done'/'failed' son estados
         terminales: dibujan una vez y paran, nunca infinite. */
      .icon-waiting .ring{opacity:.6;transform-origin:center}
      .icon-busy circle{fill:currentColor;transform-origin:center}
      .icon-sending{transform-origin:center}
      .icon-done .mark,.icon-failed .mark{stroke-dasharray:24;stroke-dashoffset:0}
      @media (prefers-reduced-motion:no-preference){
        @keyframes auroraBreathe{0%,100%{opacity:1}50%{opacity:.55}}
        .aurora svg{animation:auroraBreathe 2.6s ease-in-out infinite}
        @keyframes ringPing{0%{transform:scale(.35);opacity:.95}100%{transform:scale(2.4);opacity:0}}
        .icon-waiting .ring{animation:ringPing 1.6s ease-out infinite}
        .icon-waiting .ring2{animation:ringPing 1.6s ease-out infinite;animation-delay:.8s}
        @keyframes dotPulse{0%,80%,100%{transform:scale(.55);opacity:.35}40%{transform:scale(1);opacity:1}}
        .icon-busy .d1{animation:dotPulse 1.1s ease-in-out infinite}
        .icon-busy .d2{animation:dotPulse 1.1s ease-in-out infinite;animation-delay:.15s}
        .icon-busy .d3{animation:dotPulse 1.1s ease-in-out infinite;animation-delay:.3s}
        @keyframes sendLaunch{
          0%{transform:translate(0,0) rotate(0deg);opacity:1}
          45%{transform:translate(6px,-6px) rotate(10deg);opacity:0}
          50%{transform:translate(-5px,5px) rotate(-10deg);opacity:0}
          100%{transform:translate(0,0) rotate(0deg);opacity:1}
        }
        .icon-sending{animation:sendLaunch 1.2s ease-in-out infinite}
        .icon-done .mark,.icon-failed .mark{stroke-dashoffset:24;animation:markDraw 380ms ease forwards;animation-delay:80ms}
        @keyframes markDraw{to{stroke-dashoffset:0}}
      }
    </style>
    <div class="frame" role="status" aria-live="polite">
      <div class="control" style="--tone:${DEFAULT_ACCENT}">
        <span class="seg aurora" id="aurora-mark"></span>
        <span class="seg phase" id="phase-mark"></span>
        <span class="seg time" id="time-text"></span>
        <span class="sr-only" id="sr-status"></span>
        <button class="stop" type="button" title="Stop" aria-label="Stop this turn">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>
          <span class="txt">Stop</span>
        </button>
      </div>
    </div>`;
    document.documentElement.appendChild(host);
    shadow.querySelector('.stop')?.addEventListener('click', requestStop);
    return true;
  }

  // Regenera el SVG del ícono con un id de gradiente nuevo en cada cambio de
  // tono, en vez de mutar el gradiente existente. Confirmado a mano: mutar
  // --tone (o el propio stop-color de un <stop> por JS) actualiza el valor
  // computado, pero en ciertos pipelines de pintado de Chromium el
  // <linearGradient> referenciado por url(#id) queda cacheado con el color
  // viejo y nunca se repinta -- un id nuevo por cambio evita el problema de
  // raíz en vez de pelear con el bug de repintado.
  function iconAurora(tone) {
    const uid = 'aurora-grad-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <defs><linearGradient id="${uid}" x1="2" y1="20" x2="22" y2="3" gradientUnits="userSpaceOnUse">
        <stop offset="0" stop-color="#4ade80"/><stop offset="0.55" stop-color="#22d3ee"/><stop offset="1" stop-color="${tone}"/>
      </linearGradient></defs>
      <path d="M2 19c3-5 5-8 8-8s4 6 8 3" stroke="url(#${uid})"/>
      <path d="M2 15c3-4 6-6 9-5s5 5 9 2" stroke="url(#${uid})" opacity="0.6"/>
      <path d="M3 10c3-3 6-4 8-2s5 4 9 1" stroke="url(#${uid})" opacity="0.35"/>
    </svg>`;
  }

  function iconWaiting() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="icon-waiting" style="overflow:visible">'
      + '<circle class="ring" cx="12" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/>'
      + '<circle class="ring2" cx="12" cy="12" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/>'
      + '<circle cx="12" cy="12" r="2.6" fill="currentColor"/>'
      + '</svg>';
  }
  function iconBusy() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true" class="icon-busy">'
      + '<circle class="d1" cx="5" cy="12" r="2.1"/><circle class="d2" cx="12" cy="12" r="2.1"/><circle class="d3" cx="19" cy="12" r="2.1"/>'
      + '</svg>';
  }
  function iconSending() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="icon-sending" style="overflow:visible">'
      + '<path d="m3 11 18-8-8 18-2-8-8-2Z"/><path d="m11 13 5-5"/>'
      + '</svg>';
  }
  function iconDone() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="icon-done">'
      + '<path class="mark" d="M5 12.5l4.5 4.5L19 7"/>'
      + '</svg>';
  }
  function iconFailed() {
    return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="icon-failed">'
      + '<path class="mark" d="M6 6l12 12M18 6 6 18"/>'
      + '</svg>';
  }
  const ICON_BUILDERS = Object.freeze({
    waiting: iconWaiting, busy: iconBusy, sending: iconSending, done: iconDone, failed: iconFailed,
  });

  function fmtElapsed(ms) {
    const n = Number(ms) || 0;
    if (n <= 0) return '';
    return n >= 10000 ? `${Math.round(n / 1000)}s` : `${(n / 1000).toFixed(1)}s`;
  }

  function current() {
    return [...runs.values()].sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0))[0] || null;
  }

  function render() {
    if (disposed) return;
    if (document.documentElement?.dataset?.[OWNER_DATASET] !== instanceToken) {
      // Otra generación tomó el control después de un reload. Apagá este
      // reloj/listeners sin tocar el DOM que ahora pertenece a la nueva.
      dispose(true);
      return;
    }
    globalThis.__auroraCircuito?.tick();
    const run = current();
    // Preferí siempre la tool activa; si no hay ninguna pero el turno sigue
    // "capturando" (background todavía no vio ninguna tool), mostrá ese
    // estado sintético en vez de esconder la píldora del todo.
    const active = run || (turnIndicatorActive
      ? { phase: 'captured', toolName: '', label: turnIndicatorLabel, synthetic: true }
      : null);
    // El tiempo mostrado nunca avanzaba solo: background sólo manda un
    // elapsedMs fresco en momentos puntuales (arrancar/cambiar de fase), así
    // que una tool larga se quedaba pegada en el valor de cuando arrancó
    // ("en 0"). Mientras haya algo que mostrar, un latido propio recalcula
    // el tiempo contra un timestamp de arranque real -- sin depender de que
    // background siga empujando mensajes.
    if (active && !tickTimer) tickTimer = setInterval(render, 500);
    else if (!active && tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (active && !active.synthetic && active.requestId && active.startedAtMs
        && Date.now() - active.startedAtMs >= STALE_EXECUTION_MS + STALE_GRACE_MS
        && !staleStopSent.has(String(active.requestId))) {
      const requestId = String(active.requestId);
      staleStopSent.add(requestId);
      window.postMessage({
        type: 'AURORA_VIGILIA_STOP_TURN_REQUEST',
        nonce: `vigilia-stale-stop-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        requestId,
        reason: 'vigilia_execution_timeout',
      }, '*');
    }
    if (!active) {
      if (host) { try { host.remove(); } catch (_) {} }
      host = null; shadow = null;
      const root = document.documentElement;
      if (root?.dataset) {
        delete root.dataset.auroraToolPhase;
        delete root.dataset.auroraToolRequestId;
        delete root.dataset.auroraToolName;
      }
      return;
    }
    if (!ensureHost()) return;
    const phase = String(active.phase || 'captured');
    const tone = active.synthetic ? (accent || DEFAULT_ACCENT) : (TONES[phase] || DEFAULT_ACCENT);
    const family = active.synthetic ? 'waiting' : (ICON_FAMILY[phase] || 'waiting');
    const control = shadow.querySelector('.control');
    control.style.setProperty('--tone', tone);
    shadow.querySelector('#aurora-mark').innerHTML = iconAurora(tone);
    shadow.querySelector('#phase-mark').innerHTML = (ICON_BUILDERS[family] || iconWaiting)();
    const timeEl = shadow.querySelector('#time-text');
    if (active.synthetic) {
      timeEl.textContent = fmtElapsed(Date.now() - turnStartedAtMs);
    } else if (phase === 'countdown') {
      const sec = active.detail?.seconds;
      const upd = active.detail?.update;
      // Modo manual: seconds === -1 o update === 'Manual' → mostrar etiqueta
      // sin sufijo "s" para indicar espera de aprobación explícita.
      if (sec === -1 || upd === 'Manual') {
        timeEl.textContent = String(upd || 'Manual');
      } else {
        timeEl.textContent = `${sec ?? upd ?? ''}s`;
      }
    } else if (phase === 'multipart_waiting') {
      timeEl.textContent = `${active.detail?.parte || '?'}/${active.detail?.total || '?'}`;
    } else {
      // active.elapsedMs es del último mensaje que mandó background, que
      // puede ser de hace rato -- una tool larga se veía pegada en ese
      // valor viejo. active.startedAtMs es estable entre mensajes (show lo
      // preserva), así que recalcular contra reloj real es lo que hace que
      // el número avance solo entre mensaje y mensaje.
      timeEl.textContent = fmtElapsed(active.startedAtMs ? Date.now() - active.startedAtMs : active.elapsedMs);
    }
    const label = active.synthetic ? turnIndicatorLabel : (active.label || LABELS[phase] || phase);
    const toolPrefix = !active.synthetic && active.toolName ? `${active.toolName} · ` : '';
    const detail = String(active.update || active.detail?.update || '').replace(/\s+/g, ' ').trim().slice(0, 200);
    const fullText = `${toolPrefix}${label}${detail ? ` — ${detail}` : ''}`;
    control.title = fullText;
    // El pill visible es solo íconos + tiempo -- este texto oculto es lo
    // único que un lector de pantalla tiene para anunciar con aria-live,
    // ya que cambiar un atributo title no dispara ninguna announcement.
    const srEl = shadow.querySelector('#sr-status');
    if (srEl) srEl.textContent = fullText;
    const root = document.documentElement;
    if (root?.dataset) {
      root.dataset.auroraToolPhase = phase;
      root.dataset.auroraToolRequestId = String(active.requestId || '');
      root.dataset.auroraToolName = String(active.toolName || '');
    }
    shadow.querySelector('.frame')?.classList.add('on');
  }

  function schedule(id, phase) {
    clearTimer(id);
    const delay = HIDE_MS[phase];
    if (!Number.isFinite(delay)) return;
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      runs.delete(id);
      render();
    }, delay));
  }

  function show(message) {
    const id = String(message?.requestId || '');
    if (!id) return false;
    const phase = String(message.phase || 'captured');
    const previous = runs.get(id);
    if (['completed', 'delivered', 'error', 'cancelled'].includes(phase)) staleStopSent.delete(id);
    // Estable entre mensajes de la MISMA tool: el primer mensaje puede traer
    // un elapsedMs ya adelantado (la tool empezó antes de que esto se
    // enterara) -- restarlo ancla el arranque al instante real en vez de a
    // cuándo llegó el primer mensaje.
    const startedAtMs = previous?.startedAtMs ?? (Date.now() - Number(message.elapsedMs || 0));
    runs.set(id, { ...previous, ...message, phase, ts: Date.now(), startedAtMs });
    schedule(id, phase);
    render();
    return true;
  }

  function setTurnIndicator(state) {
    if (state?.theme?.accent) accent = String(state.theme.accent);
    const wasActive = turnIndicatorActive;
    turnIndicatorActive = state?.active === true;
    turnIndicatorLabel = String(state?.label || CAPTURING_LABEL);
    if (turnIndicatorActive && !wasActive) turnStartedAtMs = Date.now();
    render();
  }

  function requestStop() {
    if (disposed || stopBusy || !shadow) return;
    stopBusy = true;
    const button = shadow.querySelector('.stop');
    button.disabled = true;
    const nonce = `vigilia-turn-stop-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const timeout = setTimeout(() => finish({ ok: false }), 5000);

    function finish(result) {
      window.removeEventListener('message', onAck);
      clearTimeout(timeout);
      stopBusy = false;
      button.disabled = false;
      if (result?.ok) {
        // Si el service worker se recargó, ya pudo perder el turno que creó
        // esta píldora. El ACK sigue siendo autoritativo, así que el Stop
        // también debe limpiar el estado visual conservado en esta página.
        for (const id of runs.keys()) clearTimer(id);
        runs.clear();
        staleStopSent.clear();
        turnIndicatorActive = false;
        turnStartedAtMs = 0;
        render();
      } else {
        button.classList.add('stop-failed');
        setTimeout(() => button?.classList.remove('stop-failed'), 1400);
      }
    }
    function onAck(event) {
      const data = event?.data;
      if (event.source !== window || data?.type !== 'AURORA_VIGILIA_STOP_TURN_ACK' || data.nonce !== nonce) return;
      finish(data);
    }

    window.addEventListener('message', onAck);
    const active = current();
    const requestId = String(active?.requestId
      || document.documentElement?.dataset?.auroraToolRequestId || '');
    window.postMessage({ type: 'AURORA_VIGILIA_STOP_TURN_REQUEST', nonce, requestId }, '*');
  }

  // channelId de este frame (lo publica el relay en el dataset del <html>,
  // legible desde el mundo ISOLATED). Vacío en una pestaña normal.
  function miChannelId() {
    try {
      return String(JSON.parse(document.documentElement?.dataset?.auroraRelaySurfaceContext || '{}')?.channelId || '');
    } catch (_) { return ''; }
  }

  function onMessage(message, _sender, sendResponse) {
    if (message?.type === 'AURORA_VIGILIA_INDICATOR_STATE') {
      // Con channelId: es una difusión para un panel concreto -> sólo el que
      // coincide. Sin channelId: entrega dirigida a la pestaña, se acepta.
      const canal = String(message.channelId || '');
      if (canal && canal !== miChannelId()) {
        try { sendResponse({ ok: false, skipped: true }); } catch (_) {}
        return false;
      }
      setTurnIndicator(message);
      try { sendResponse({ ok: true }); } catch (_) {}
      return false;
    }
    if (message?.type === 'AURORA_THEME_TOKENS' || message?.type === 'AURORA_THEME_CHANGED') {
      if (message.tokens?.accent) accent = String(message.tokens.accent);
      return undefined;
    }
    if (message?.type !== 'AURORA_AGENTIC_PROGRESS') return undefined;
    // La difusión llega a todos los frames de proveedor; sólo pinta el que
    // corresponde al panel (o la pestaña, cuando no hay channelId).
    const canalP = String(message.origin?.channelId || '');
    const ok = (!canalP || canalP === miChannelId()) ? show(message) : false;
    // Reflejar SIEMPRE al MAIN: el relay lo enruta por su paneId. En una
    // pestaña normal esta copia es inocua porque no hay parent Aurora.
    try {
      window.postMessage({ type: 'AURORA_VIGILIA_PROGRESS_EVENT', payload: message }, '*');
    } catch (_) {}
    try { sendResponse({ ok }); } catch (_) {}
    return false;
  }

  function onWindowMessage(event) {
    if (event.data?.type !== 'AURORA_THEME_TOKENS' && event.data?.type !== 'AURORA_THEME_CHANGED') return;
    if (event.data.tokens?.accent) accent = String(event.data.tokens.accent);
  }

  function dispose(preserveReplacementDom = false) {
    disposed = true;
    window.removeEventListener('message', onWindowMessage);
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch (_) {}
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear(); runs.clear(); staleStopSent.clear();
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (!preserveReplacementDom) {
      try {
        if (!host?.dataset?.auroraProgressOwner || host.dataset.auroraProgressOwner === instanceToken) host?.remove();
      } catch (_) {}
      if (document.documentElement?.dataset?.[OWNER_DATASET] === instanceToken) {
        delete document.documentElement.dataset[OWNER_DATASET];
      }
    }
    host = null; shadow = null;
  }

  document.documentElement.dataset[OWNER_DATASET] = instanceToken;
  document.getElementById(HOST_ID)?.remove();
  // Un contexto anterior puede haber desaparecido durante un reload y dejar
  // sólo DOM/datasets huérfanos. La instancia nueva parte siempre de cero;
  // background volverá a publicar cualquier turno que siga realmente vivo.
  if (document.documentElement?.dataset) {
    delete document.documentElement.dataset.auroraToolPhase;
    delete document.documentElement.dataset.auroraToolRequestId;
    delete document.documentElement.dataset.auroraToolName;
  }
  chrome.runtime.onMessage.addListener(onMessage);
  window.addEventListener('message', onWindowMessage);
  globalThis.__auroraVigiliaProgress = {
    build: BUILD, show, dispose, snapshot: () => current(),
  };
  globalThis.__auroraCircuito?.registrar(dispose);
})();
