(() => {
  'use strict';

  const BUILD = '2026-09-12.1-attach-waiting-reset';
  if (globalThis.__auroraCircuitoDisparado) return;
  if (document.documentElement?.dataset?.auroraAddonSteering === '0') return;
  const previous = globalThis.__auroraSteeringControl;
  if (previous?.build === BUILD) return;
  try { previous?.dispose?.(); } catch (_) {}

  const HOST_ID = 'aurora-vigilia-steering-host';
  const DEFAULT_ACCENT = '#a78bfa';
  // Prompts custom + historial: viven en la DB de Aurora (vía el SW), nunca en
  // storage del navegador. Ver requestSteeringStore / VIGILIA_STEERING_STORE_CDP.
  // Los iconos se mantienen como SVG con currentColor: el tono llega desde
  // Aurora mediante --tone y atraviesa el shadow root sin copiar una paleta
  // fija de cada proveedor.
  const CONTROL_ICONS = Object.freeze({
    attach: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg>',
    waiting: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1m-8.6 8.6-2.1 2.1"/></svg>',
    queued: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4.2 4.2L19 6.5"/></svg>',
    error: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8v5m0 4h.01"/><path d="M10.3 3.8 2.9 17a2 2 0 0 0 1.7 3h14.8a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0Z"/></svg>',
  });

  const COMPOSERS = Object.freeze([
    '#prompt-textarea',
    'form [contenteditable=true]',
    'rich-textarea .ql-editor[contenteditable=true]',
    '.input-area .ql-editor[contenteditable=true]',
    'textarea[placeholder]',
  ]);

  // Controles @ (acciones del ciclo, no prompts) — siguen hardcoded.
  const BUILTIN_CONTROLS = [
    { id: 'pause', label: 'Pausar próxima tool', kind: 'control', prefix: '@', action: 'pause_next_tool' },
    { id: 'resume', label: 'Reanudar ciclo', kind: 'control', prefix: '@', action: 'resume_tool' },
    { id: 'reprocess', label: 'Reprocesar última tool', kind: 'control', prefix: '@', action: 'reprocess_last_tool' },
    { id: 'stop', label: 'Detener generación', kind: 'control', prefix: '@', action: 'stop_generation' },
  ];

  // Prompts base: se siembran una sola vez en la biblioteca de Aurora
  // (/db/prompts, subtipo='steering'). Desde ahí son editables y borrables como
  // cualquier prompt. Esta lista es sólo la semilla.
  const SEED_PROMPTS = [
    { id: 'implementar', label: 'Implementar', kind: 'prompt', tier: 'simple', prefix: '/', prompt: 'Implementa la solución completa con código funcional, imports y ejemplos de uso. Explica cada archivo y cómo probarlo.' },
    { id: 'plan', label: 'Plan', kind: 'prompt', tier: 'simple', prefix: '/', prompt: 'Haz un plan paso a paso antes de tocar código. Identifica archivos, riesgos, decisiones y criterios de aceptación. No edites nada todavía.' },
    { id: 'debug', label: 'Depurar', kind: 'prompt', tier: 'simple', prefix: '/', prompt: 'Encontrá la causa raíz del problema actual. Agregá diagnóstico, reproducí el fallo y proponé la corrección mínima. No rompas nada que ya funcione.' },
    { id: 'explicar', label: 'Explicar', kind: 'prompt', tier: 'simple', prefix: '/', prompt: 'Explicá el código o concepto en lenguaje claro, con diagrama mental y ejemplos. Evitá jerga innecesaria.' },
    { id: 'refactor', label: 'Refactorizar', kind: 'prompt', tier: 'simple', prefix: '/', prompt: 'Refactorizá sin cambiar el comportamiento. Mejorá legibilidad, separación de responsabilidades y tests. Mostrá antes/después.' },
    { id: 'tests', label: 'Tests', kind: 'prompt', tier: 'simple', prefix: '/', prompt: 'Agregá pruebas automatizadas para cubrir el caso actual. Incluí casos felices, límites y errores. Ejecutá lo que puedas.' },
    { id: 'optimizar', label: 'Optimizar', kind: 'prompt', tier: 'simple', prefix: '/', prompt: 'Optimizá el rendimiento sin sacrificar claridad. Medí antes y después. Explicá trade-offs y por qué vale la pena.' },
    { id: 'ciclo_dry', label: 'Ciclo DRY', kind: 'prompt', tier: 'advanced', prefix: '/', prompt: 'Aplicá DRY de forma segura:\n1. Análisis: detectá duplicación real de lógica, configuración y decisiones.\n2. Clasificación: distinguí duplicación real de aparente y justificá.\n3. Diseño: proponé una abstracción sin acoplar módulos ni romper contratos.\n4. Refactor incremental: aplicá cambios pequeños y seguros, con tests si existen.\n5. Verificación: confirmá que el comportamiento externo no cambió.\n6. Documentación: explicá qué se unificó, por qué y qué criterios usaste.' },
    { id: 'ciclo_refactor', label: 'Ciclo Refactor', kind: 'prompt', tier: 'advanced', prefix: '/', prompt: 'Refactorizá en fases:\n1. Establecé una línea base de comportamiento.\n2. Identificá code smells y priorizalos.\n3. Aplicá transformaciones pequeñas y verificables.\n4. Mantuvi los tests verdes en cada paso.\n5. Compará el antes/después y documentá decisiones.' },
    { id: 'ciclo_estudio', label: 'Estudio de código', kind: 'prompt', tier: 'advanced', prefix: '/', prompt: 'Estudiá el código en profundidad:\n1. Trazá el flujo principal de entrada a salida.\n2. Identificá módulos, responsabilidades y dependencias.\n3. Señalá puntos frágiles y de alto acoplamiento.\n4. Explicá patrones usados y alternativas.\n5. Propusé un plan de mejora sin romper nada.' },
    { id: 'ciclo_clean_code', label: 'Clean Code Zero to Hero', kind: 'prompt', tier: 'advanced', prefix: '/', prompt: 'Aplicá principios de Clean Code:\n1. Nombres con intención.\n2. Funciones cortas y enfocadas.\n3. Comentarios que expliquen el porqué, no el qué.\n4. Formato consistente.\n5. Objetos y estructuras bien delimitados.\n6. Manejo de errores claro.\nRecorré el código y mostrá mejoras concretas.' },
    { id: 'ciclo_debug', label: 'Ciclo Debug', kind: 'prompt', tier: 'advanced', prefix: '/', prompt: 'Ciclo completo de depuración:\n1. Reproducí el fallo y describilo con precisión.\n2. Formulá hipótesis y ordenalas por probabilidad.\n3. Agregá diagnóstico dirigido, no aleatorio.\n4. Identificá la causa raíz, no el síntoma.\n5. Aplicá la corrección mínima.\n6. Verificá el fix y agregá una prueba de regresión.' },
    { id: 'ciclo_diseno', label: 'Ciclo Diseño', kind: 'prompt', tier: 'advanced', prefix: '/', prompt: 'Diseñá una solución completa:\n1. Relevá requisitos funcionales y no funcionales.\n2. Explorá alternativas y elegí justificando.\n3. Definí arquitectura, módulos e interfaces.\n4. Especificá riesgos y mitigaciones.\n5. Entregá un plan de implementación por fases.' },
    { id: 'ciclo_arquitectura', label: 'Ciclo Arquitectura', kind: 'prompt', tier: 'advanced', prefix: '/', prompt: 'Evaluá la arquitectura:\n1. Modelá componentes y dependencias.\n2. Identificá cuellos de botella y puntos únicos de fallo.\n3. Revisá escalabilidad, mantenibilidad y seguridad.\n4. Proponé una arquitectura objetivo y un plan de migración.\n5. Definí criterios de aceptación.' },
    { id: 'ciclo_sistema', label: 'Ciclo Sistema', kind: 'prompt', tier: 'advanced', prefix: '/', prompt: 'Analizá el sistema completo:\n1. Identificá entradas, salidas y actores.\n2. Trazá el flujo de datos y control.\n3. Revisá integraciones y contratos.\n4. Detectá modos de fallo y plan de contingencia.\n5. Entregá una vista ejecutiva y una técnica.' },
  ];
  const SEED_PROMPT_IDS = new Set(SEED_PROMPTS.map(p => p.id));

  // Presets del retardo de entrega (ver background _messageTiming). 'global' =
  // heredar del valor de Ajustes; el resto son ms. 'custom' abre el slider.
  const TIMING_PRESETS = [
    { id: 'global', label: 'Global', ms: null },
    { id: 'instant', label: 'Instantáneo', ms: 0 },
    { id: 'rec', label: '4s', ms: 4000 },
    { id: 'safe', label: '15s', ms: 15000 },
    // Manual: Aurora no procesa automáticamente; espera a que el usuario
    // presione Reprocesar para ejecutar cada tool detectada.
    { id: 'manual', label: 'Manual', ms: -1 },
    { id: 'custom', label: 'Personalizado', ms: 'custom' },
  ];
  const TIMING_FIELDS = [
    { field: 'toolDelayMs', title: 'Antes de procesar una tool' },
    { field: 'autoContinueDelayMs', title: 'Antes de autocontinuar' },
  ];

  let commands = [...BUILTIN_CONTROLS];
  let promptsLoaded = false;
  let host = null, shadow = null;
  let attachBtn = null, continueBtn = null, replayBtn = null, fastBtn = null, timingBtn = null, hardwareBtn = null, terminalBtn = null, cancelCmdBtn = null;
  let runningCmd = null, runTimer = null;
  let steeringPanel = null, fastPanel = null, timingPanel = null, hardwarePanel = null, approvalPanel = null;
  let approvalId = '';
  let timingGlobal = { toolDelayMs: 0, autoContinueDelayMs: 0 };
  let timingTab = {};
  let timingLoaded = false;
  const timingCustom = new Set();
  let hardwareTimer = null;
  let hardwareLoaded = false;
  let textarea = null, sendBtn = null, cancelBtn = null, historyEl = null;
  let simpleSlider = null, advancedSlider = null, customListEl = null, autoPromptInput = null;
  let queued = false, queuedChars = 0, queuedCompact = false, waiting = false;
  let steeringDeliveryPending = null;
  let replayPending = false;
  let autoContinue = false, autoContinuePrompt = 'Continúa con el trabajo.', autoStatusRequested = false;
  let autoTogglePending = false, autoStatusEpoch = 0;
  let disposed = false, resetTimer = null, lastQueuedText = '', history = [], editMode = false;
  let activeTab = 'redactar', slashOpen = false, slashItems = [], slashIndex = 0;
  let accent = DEFAULT_ACCENT;

  // Prompts de la columna = biblioteca de Aurora (/db/prompts subtipo='steering')
  // vía el SW. `payload` = { id?, nombre?, contenido?, categoria?, prompts? }.
  function requestPrompts(op, payload, cb) {
    if (disposed) return;
    const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const timeout = setTimeout(() => { window.removeEventListener('message', onAck); cb?.({ ok: false }); }, 20000);
    function onAck(event) {
      const data = event?.data;
      if (data?.type !== 'AURORA_VIGILIA_STEERING_ACK' || data.nonce !== nonce) return;
      window.removeEventListener('message', onAck);
      clearTimeout(timeout);
      cb?.(data);
    }
    window.addEventListener('message', onAck);
    window.postMessage({
      type: 'AURORA_VIGILIA_STEERING', nonce,
      action: `steering_prompts_${op}`,
      ...(payload || {}),
    }, '*');
  }

  function rowsToCommands(rows) {
    const prompts = (Array.isArray(rows) ? rows : []).map(r => ({
      id: String(r.id),
      dbId: String(r.id),
      label: String(r.nombre || r.id || '').trim() || String(r.id),
      prompt: String(r.contenido || ''),
      tier: r.categoria === 'advanced' ? 'advanced' : 'simple',
      kind: 'prompt', prefix: '/',
      custom: !SEED_PROMPT_IDS.has(String(r.id)),
    }));
    commands = [...BUILTIN_CONTROLS, ...prompts];
    promptsLoaded = true;
    renderSliders();
  }

  function loadSteeringPrompts() {
    requestPrompts('list', null, data => {
      if (!data?.ok) return;
      const rows = Array.isArray(data.prompts) ? data.prompts : [];
      if (!rows.length && !data.seeded) {
        rowsToCommands(SEED_PROMPTS.map(p => ({ id: p.id, nombre: p.label, contenido: p.prompt, categoria: p.tier })));
        requestPrompts('seed', { prompts: SEED_PROMPTS.map(p => ({ id: p.id, label: p.label, prompt: p.prompt, tier: p.tier })) }, res => {
          if (res?.ok && Array.isArray(res.prompts) && res.prompts.length) rowsToCommands(res.prompts);
        });
        return;
      }
      rowsToCommands(rows);
    });
    requestPrompts('history_list', null, data => {
      if (!data?.ok || !Array.isArray(data.history)) return;
      history = data.history.map(h => String(h?.contenido || h || '')).filter(Boolean).slice(-8);
      renderHistory();
    });
  }

  function composerInput() { for (const s of COMPOSERS) { const n = document.querySelector(s); if (n) return n; } return null; }
  function composerAnchor() { const i = composerInput(); return i?.closest?.('form') || i?.closest?.('.input-area') || i?.closest?.('rich-textarea') || i; }
  function readDraft() { return String(textarea?.value || '').trim(); }

  // Guarda de foco del attach-message. clickKeepingFocus (relay-utils) sólo
  // cubre ~500 ms alrededor del submit; ChatGPT re-enfoca SU composer cuando
  // arranca y cuando termina de responder — mucho después de esa ventana — y
  // se lleva el foco del usuario que todavía está escribiendo acá. Mientras el
  // textarea tenga el foco, cualquier focusin que lo saque del panel se
  // revierte. Se desarma con un click real del usuario fuera del panel.
  let focoGuardActivo = false;
  let focoGuardHits = [];
  let focoGuardPausaHasta = 0;

  function activeElementDeep() {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  function armarFocoGuard() { focoGuardActivo = true; focoGuardHits = []; }
  function soltarFocoGuard() { focoGuardActivo = false; focoGuardHits = []; }

  function onDocFocusIn(event) {
    if (disposed || !focoGuardActivo || !textarea || !host) return;
    if (Date.now() < focoGuardPausaHasta) return;
    // Retargeting: un focusin dentro de nuestro shadow llega con target = host.
    if (event.target === host || host.contains?.(event.target)) return;
    // Sólo hay algo que proteger si el usuario estaba redactando.
    if (!readDraft() && activeElementDeep() !== textarea) { soltarFocoGuard(); return; }
    // Tope anti-bucle: si el sitio insiste demasiado seguido, backoff.
    const now = Date.now();
    focoGuardHits = focoGuardHits.filter(t => now - t < 1500);
    focoGuardHits.push(now);
    if (focoGuardHits.length > 15) { focoGuardPausaHasta = now + 1200; focoGuardHits = []; return; }
    // Nunca blur síncrono acá: la entrega CDP de Aurora enfoca el composer y
    // corre execCommand en el mismo task; un blur inmediato la rompería. El
    // microtask corre después de ese trabajo síncrono.
    queueMicrotask(() => {
      if (disposed || !focoGuardActivo || !textarea) return;
      try { activeElementDeep()?.blur?.(); } catch (_) {}
      try { textarea.focus({ preventScroll: true }); } catch (_) {}
      if (steeringPanel && steeringPanel.hidden !== false) setSteeringOpen(true, 'redactar');
    });
  }

  function anyPanelOpen() {
    return (steeringPanel && !steeringPanel.hidden)
      || (fastPanel && !fastPanel.hidden)
      || (timingPanel && !timingPanel.hidden);
  }

  // Columna vertical en la esquina inferior derecha, pegada al piso. No se
  // ancla al composer del proveedor: así nunca tapa el chatbox ni salta con su
  // layout. El panel emergente es su propia caja fixed que abre hacia arriba.
  function position() {
    if (!host?.isConnected) return;
    host.style.top = 'auto';
    host.style.bottom = 'calc(72px + env(safe-area-inset-bottom,0px))';
    host.style.right = 'calc(8px + env(safe-area-inset-right,0px))';
    host.style.left = 'auto';
    host.style.transform = 'none';
    host.style.width = 'auto';
    host.dataset.auroraAnchored = 'floor';
    host.dataset.auroraPanel = anyPanelOpen() ? 'open' : 'closed';
  }

  function paint(state = 'idle', detail = '') {
    if (!attachBtn) return;
    attachBtn.dataset.state = state;
    attachBtn.disabled = waiting;
    const label = shadow.querySelector('.attach-label');
    const icon = shadow.querySelector('.attach-icon');
    const copy = {
      idle: ['Adjuntar a próxima tool', 'attach'],
      waiting: [detail || 'Trabajando…', 'waiting'],
      queued: [`Adjunto a próxima tool${detail ? ' · ' + detail : ''}`, 'queued'],
      queued_compact: ['', 'queued'],
      sent: ['Enviado junto con la tool', 'queued'],
      error: [detail || 'No se pudo adjuntar', 'error'],
    }[state] || ['Adjuntar a próxima tool', 'attach'];
    if (label) label.textContent = copy[0];
    if (icon) icon.innerHTML = CONTROL_ICONS[copy[1]] || CONTROL_ICONS.attach;
    if (cancelBtn) cancelBtn.hidden = !queued || waiting;
    attachBtn.title = state === 'idle' ? 'Escribir una indicación para adjuntarla al próximo resultado de una tool' : copy[0];
    position();
  }

  function temporary(state, detail, delay = 3200) {
    clearTimeout(resetTimer);
    paint(state, detail);
    resetTimer = setTimeout(() => { if (!disposed && !queued && !waiting) paint('idle'); }, delay);
  }

  function paintAutoContinue() {
    if (!continueBtn) return;
    continueBtn.dataset.active = autoContinue ? 'true' : 'false';
    continueBtn.setAttribute('aria-pressed', String(autoContinue));
    continueBtn.title = autoContinue
      ? `Autocontinuar activo: ${autoContinuePrompt}`
      : 'Activar autocontinuar (>>)';
    if (autoPromptInput && document.activeElement !== autoPromptInput) {
      autoPromptInput.value = autoContinuePrompt;
    }
  }

  function closeSlash() {
    const el = shadow.querySelector('.slash-menu');
    if (el) el.hidden = true;
    slashOpen = false; slashItems = []; slashIndex = 0;
  }

  function setSteeringOpen(value, tab = activeTab) {
    if (steeringPanel) steeringPanel.hidden = !value;
    if (fastPanel) fastPanel.hidden = true;
    if (timingPanel) timingPanel.hidden = true;
    attachBtn?.setAttribute('aria-expanded', String(value));
    fastBtn?.setAttribute('aria-expanded', 'false');
    timingBtn?.setAttribute('aria-expanded', 'false');
    if (value) { activeTab = tab; setTab(tab); } else { closeSlash(); }
    position();
  }

  function setFastOpen(value) {
    if (fastPanel) fastPanel.hidden = !value;
    if (steeringPanel) steeringPanel.hidden = true;
    if (timingPanel) timingPanel.hidden = true;
    fastBtn?.setAttribute('aria-expanded', String(value));
    attachBtn?.setAttribute('aria-expanded', 'false');
    timingBtn?.setAttribute('aria-expanded', 'false');
    closeSlash();
    position();
  }

  function setTimingOpen(value) {
    if (timingPanel) timingPanel.hidden = !value;
    if (steeringPanel) steeringPanel.hidden = true;
    if (fastPanel) fastPanel.hidden = true;
    timingBtn?.setAttribute('aria-expanded', String(value));
    attachBtn?.setAttribute('aria-expanded', 'false');
    fastBtn?.setAttribute('aria-expanded', 'false');
    closeSlash();
    if (value) requestTiming('get', null, () => renderTimingPanel());
    position();
  }

  // Aurora UI/UX for this feature is Vesper-exclusive. Aurora is kept for relays and
  // backend plumbing only; this widget is the single Aurora-side surface and must not grow.
  function showApproval(approval) {
    if (!approvalPanel) return;
    approvalId = String(approval?.id || '');
    approvalPanel.hidden = !approvalId;
    if (!approvalId) return;
    setSteeringOpen(false);
    setFastOpen(false);
    setTimingOpen(false);
    approvalPanel.querySelector('[data-approval-risk]').textContent = String(approval.risk || '');
    approvalPanel.querySelector('[data-approval-cmd]').textContent = String(approval.command || '');
    position();
  }

  // Running indicator and cancel are widget-only. Any richer Aurora UI/UX for them is Vesper-exclusive.
  function paintRunning() {
    if (!terminalBtn) return;
    const running = runningCmd !== null;
    terminalBtn.dataset.running = String(running);
    if (cancelCmdBtn) cancelCmdBtn.hidden = !running;
    const seconds = running ? Math.round((Date.now() - runningCmd.since) / 1000) : 0;
    terminalBtn.title = running
      ? `Terminal espejo · bash ${seconds} s`
      : 'Abrir terminal espejo (comandos de la IA)';
  }

  function trackCommand(message) {
    const ended = ['delivering', 'delivered', 'error', 'cancelled', 'completed'].includes(message.phase);
    if (message.phase === 'executing' && message.toolName === 'bash') {
      runningCmd = { requestId: message.requestId, since: Date.now() - Number(message.elapsedMs || 0) };
      clearInterval(runTimer);
      runTimer = setInterval(paintRunning, 1000);
    } else if (runningCmd && message.requestId === runningCmd.requestId && ended) {
      runningCmd = null;
      clearInterval(runTimer);
      runTimer = null;
    }
    paintRunning();
  }

  function decideApproval(decision) {
    const id = approvalId;
    if (!id) return;
    showApproval(null);
    chrome.runtime.sendMessage({ type: 'VIGILIA_APPROVAL_DECIDE', id, decision }, result => {
      void chrome.runtime.lastError;
      if (!result?.ok) temporary('error', 'No se pudo enviar la decisión', 2600);
    });
  }

  function toggleSteering(tab = 'redactar') {
    const opening = steeringPanel?.hidden !== false;
    if (opening) setSteeringOpen(true, tab); else setSteeringOpen(false);
  }

  function toggleFast() {
    const opening = fastPanel?.hidden !== false;
    if (opening) setFastOpen(true); else setFastOpen(false);
  }

  function toggleTiming() {
    const opening = timingPanel?.hidden !== false;
    if (opening) setTimingOpen(true); else setTimingOpen(false);
  }

  function setTab(tab) {
    activeTab = tab;
    shadow.querySelectorAll('[data-tab]').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tab));
    shadow.querySelectorAll('.tab-pane').forEach(pane => pane.hidden = pane.dataset.pane !== tab);
    if (tab === 'redactar') queueMicrotask(() => textarea?.focus());
    if (tab === 'historial') renderHistory();
    position();
  }

  function renderSlash() {
    const el = shadow.querySelector('.slash-menu');
    if (!el) return;
    el.innerHTML = '';
    if (!slashItems.length) { el.hidden = true; slashOpen = false; return; }
    slashItems.forEach((item, index) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slash-item' + (index === slashIndex ? ' active' : '');
      btn.innerHTML = `<span class="slash-id">${item.prefix}${item.id}</span><span class="slash-label">${item.label} · ${item.kind === 'control' ? 'control' : item.tier}</span>`;
      btn.addEventListener('mousedown', event => { event.preventDefault(); chooseSlash(item); });
      el.appendChild(btn);
    });
    el.hidden = false; slashOpen = true;
  }

  function chooseSlash(item) {
    if (!textarea) return;
    const value = textarea.value;
    const cursor = textarea.selectionStart ?? value.length;
    const before = value.slice(0, cursor);
    const match = before.match(/[@/][\w:]*$/);
    if (!match) return;
    const start = cursor - match[0].length;
    const insert = item.kind === 'control' ? `@${item.id}` : item.prompt || '';
    textarea.value = value.slice(0, start) + insert + value.slice(cursor);
    const newCursor = start + insert.length;
    textarea.selectionStart = textarea.selectionEnd = newCursor;
    closeSlash(); textarea.focus();
  }

  function updateSlashMenu() {
    if (!textarea) return;
    const value = textarea.value;
    const cursor = textarea.selectionStart ?? value.length;
    const before = value.slice(0, cursor);
    const match = before.match(/[@/]([\w:]*)$/);
    if (!match) { closeSlash(); return; }
    const prefix = match[0][0];
    const query = match[1] || '';
    slashItems = commands.filter(cmd => {
      if (cmd.prefix !== prefix) return false;
      return !query || cmd.id.includes(query) || cmd.label.toLowerCase().includes(query.toLowerCase());
    }).slice(0, 12);
    slashIndex = 0;
    renderSlash();
  }

  function renderHistory() {
    if (!historyEl) return;
    historyEl.innerHTML = '';
    if (!history.length) {
      const empty = document.createElement('div');
      empty.className = 'history-empty';
      empty.textContent = 'Sin historial de prompts.';
      historyEl.appendChild(empty);
      return;
    }
    history.slice().reverse().forEach((text, index) => {
      const row = document.createElement('div');
      row.className = 'history-row';
      const preview = document.createElement('button');
      preview.type = 'button';
      preview.className = 'history-item';
      preview.textContent = String(text || '').replace(/\s+/g, ' ').slice(0, 100) || '(vacío)';
      preview.addEventListener('click', () => { editMode = false; lastQueuedText = text; if (textarea) textarea.value = text; setTab('redactar'); textarea?.focus(); });
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'history-copy';
      copyBtn.textContent = '⧉';
      copyBtn.title = 'Copiar';
      copyBtn.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(text); } catch (_) {
          const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
        }
        temporary('sent', 'Texto copiado', 1800);
      });
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'history-copy';
      delBtn.textContent = '🗑';
      delBtn.title = 'Quitar de la vista (el historial es compartido con la biblioteca de Aurora)';
      delBtn.addEventListener('click', () => { history = history.filter(item => item !== text); renderHistory(); });
      row.appendChild(preview); row.appendChild(copyBtn); row.appendChild(delBtn);
      historyEl.appendChild(row);
    });
  }

  function pushHistory(text) {
    const limpio = String(text || '').trim();
    if (!limpio) return;
    history = history.filter(item => item !== limpio);
    history.push(limpio);
    history = history.slice(-8);
    requestPrompts('history_add', { contenido: limpio });
    renderHistory();
  }

  function renderSliders() {
    if (!simpleSlider || !advancedSlider) return;
    simpleSlider.innerHTML = ''; advancedSlider.innerHTML = '';
    const simples = commands.filter(c => c.kind === 'prompt' && c.tier === 'simple');
    const avanzados = commands.filter(c => c.kind === 'prompt' && c.tier === 'advanced');
    const makeButton = cmd => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'slider-item';
      b.textContent = `${cmd.custom ? '★ ' : ''}${cmd.label}`;
      b.title = 'Clic: enviar ahora · Shift+clic: usar como prompt de >>';
      b.addEventListener('click', event => {
        if (event.shiftKey) requestConfigureAutoContinue(cmd.prompt);
        else requestQuickPrompt(cmd);
      });
      return b;
    };
    simples.forEach(c => simpleSlider.appendChild(makeButton(c)));
    avanzados.forEach(c => advancedSlider.appendChild(makeButton(c)));
    renderCustomList();
  }

  function renderCustomList() {
    if (!customListEl) return;
    customListEl.innerHTML = '';
    const custom = commands.filter(c => c.custom);
    custom.forEach(cmd => {
      const row = document.createElement('div');
      row.className = 'custom-row';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'slider-item';
      btn.textContent = `${cmd.label} (${cmd.tier})`;
      btn.title = 'Clic: enviar ahora · Shift+clic: usar como prompt de >>';
      btn.addEventListener('click', event => {
        if (event.shiftKey) requestConfigureAutoContinue(cmd.prompt);
        else requestQuickPrompt(cmd);
      });
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'mini-btn';
      del.textContent = '🗑';
      del.addEventListener('click', () => {
        commands = commands.filter(c => c.id !== cmd.id);
        renderSliders();
        requestPrompts('delete', { id: cmd.dbId || cmd.id }, res => { if (!res?.ok) loadSteeringPrompts(); });
      });
      row.appendChild(btn); row.appendChild(del);
      customListEl.appendChild(row);
    });
  }

  function requestQuickPrompt(cmd) {
    if (!cmd || cmd.kind !== 'prompt') return;
    const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    postWithAck({ action: 'send_quick_prompt', nonce, text: cmd.prompt });
    pushHistory(cmd.prompt);
  }

  function requestConfigureAutoContinue(prompt) {
    const text = String(prompt || '').trim();
    if (!text || waiting) return;
    const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    postWithAck({ action: 'auto_continue_configure', nonce, prompt: text });
  }

  function requestAutoContinueStatus() {
    if (disposed) return;
    const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const epoch = autoStatusEpoch;
    const timeout = setTimeout(() => window.removeEventListener('message', onAck), 8000);
    function onAck(event) {
      const data = event?.data;
      if (data?.type !== 'AURORA_VIGILIA_STEERING_ACK' || data.nonce !== nonce) return;
      window.removeEventListener('message', onAck);
      clearTimeout(timeout);
      if (!data.ok || autoTogglePending || epoch !== autoStatusEpoch) return;
      autoContinue = data.active === true;
      autoContinuePrompt = String(data.prompt || autoContinuePrompt).trim() || 'Continúa con el trabajo.';
      paintAutoContinue();
    }
    window.addEventListener('message', onAck);
    window.postMessage({
      type: 'AURORA_VIGILIA_STEERING', nonce, action: 'auto_continue_status',
    }, '*');
  }

  // Retardo de entrega: 'get' trae el global (Ajustes) + el override de esta tab;
  // 'set' con config { toolDelayMs?, autoContinueDelayMs? } (null en un campo =
  // volver a "Global"). El estado vive en la DB de Aurora, nunca en localStorage.
  function requestTiming(action, config, cb) {
    if (disposed) return;
    const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const timeout = setTimeout(() => { window.removeEventListener('message', onAck); cb?.({ ok: false }); }, 15000);
    function onAck(event) {
      const data = event?.data;
      if (data?.type !== 'AURORA_VIGILIA_STEERING_ACK' || data.nonce !== nonce) return;
      window.removeEventListener('message', onAck);
      clearTimeout(timeout);
      if (data.ok) {
        if (data.global) timingGlobal = data.global;
        timingTab = data.tab || {};
        timingLoaded = true;
      }
      cb?.(data);
    }
    window.addEventListener('message', onAck);
    window.postMessage({
      type: 'AURORA_VIGILIA_STEERING',
      nonce,
      action: action === 'set' ? 'message_timing_set' : 'message_timing_get',
      config: config || null,
    }, '*');
  }

  function timingPresetId(field) {
    if (timingCustom.has(field)) return 'custom';
    const tabMs = timingTab?.[field];
    if (tabMs == null) return 'global';
    if (TIMING_PRESETS.some(p => typeof p.ms === 'number' && p.ms === tabMs)) {
      return TIMING_PRESETS.find(p => p.ms === tabMs).id;
    }
    return 'custom';
  }

  function renderTimingPanel() {
    if (!timingPanel) return;
    const body = timingPanel.querySelector('[data-timing-body]');
    if (!body) return;
    body.innerHTML = '';
    if (!timingLoaded) {
      const wait = document.createElement('div');
      wait.className = 'history-empty';
      wait.textContent = 'Cargando…';
      body.appendChild(wait);
      return;
    }
    for (const { field, title } of TIMING_FIELDS) {
      const section = document.createElement('div');
      section.className = 'section';
      const heading = document.createElement('div');
      heading.className = 'section-title';
      const globalSec = Math.round(Number(timingGlobal?.[field] || 0) / 1000);
      heading.textContent = `${title} · global ${globalSec}s`;
      section.appendChild(heading);

      const currentId = timingPresetId(field);
      const row = document.createElement('div');
      row.className = 'controls-grid';
      for (const preset of TIMING_PRESETS) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'control-btn timing-chip' + (preset.id === currentId ? ' active' : '');
        b.textContent = preset.label;
        b.addEventListener('click', () => {
          if (preset.id === 'custom') {
            timingCustom.add(field);
            renderTimingPanel();
            return;
          }
          timingCustom.delete(field);
          requestTiming('set', { [field]: preset.ms }, () => renderTimingPanel());
        });
        row.appendChild(b);
      }
      section.appendChild(row);

      if (currentId === 'custom') {
        const seconds = Math.round(Number(timingTab?.[field] || 0) / 1000);
        const wrap = document.createElement('div');
        wrap.className = 'timing-range';
        const range = document.createElement('input');
        range.type = 'range';
        range.min = '0'; range.max = '60'; range.step = '1';
        range.value = String(seconds);
        const out = document.createElement('span');
        out.className = 'timing-range-value';
        out.textContent = `${seconds}s`;
        range.addEventListener('input', () => { out.textContent = `${range.value}s`; });
        range.addEventListener('change', () => {
          requestTiming('set', { [field]: Number(range.value) * 1000 }, () => renderTimingPanel());
        });
        wrap.appendChild(range);
        wrap.appendChild(out);
        section.appendChild(wrap);
      }
      body.appendChild(section);
    }
  }

  function setReplayPending(active) {
    replayPending = active === true;
    if (!replayBtn) return;
    replayBtn.disabled = replayPending;
    replayBtn.setAttribute('aria-busy', String(replayPending));
    replayBtn.title = replayPending ? 'Aurora está reprocesando la última tool…' : 'Reprocesar última tool';
  }

  function postWithAck(payload) {
    if (disposed) return Promise.resolve({ ok: false, error: 'Aurora Tools no está disponible' });
    const isReplay = payload.action === 'reprocess_last_tool';
    if ((isReplay && replayPending) || (!isReplay && waiting)) {
      return Promise.resolve({ ok: false, error: 'La acción ya está en curso' });
    }
    if (isReplay) setReplayPending(true);
    else {
      waiting = true;
      paint('waiting', payload.action === 'cancel_steering' ? 'Cancelando…' : 'Enviando…');
    }
    // El reproceso tiene un contrato de 180 s en arranque.js. Su HUD espera el
    // mismo resultado sin inmovilizar Adjuntar ni los demás controles.
    // El puente de autocontinuar vence a los 20 s: no bloquear Adjuntar 60 s
    // si la confirmación del interruptor se perdió.
    const isAutoControl = payload.action === 'auto_continue_toggle'
      || payload.action === 'auto_continue_configure';
    const timeoutMs = isReplay ? 183000 : isAutoControl ? 26000 : 60000;
    let finished = false;
    let resolveRequest;
    const completion = new Promise(resolve => { resolveRequest = resolve; });
    const timeout = setTimeout(() => finish({ ok: false, error: 'Aurora no respondió' }), timeoutMs);
    function finish(result) {
      if (finished) return;
      finished = true;
      window.removeEventListener('message', onAck);
      clearTimeout(timeout);
      if (isReplay) setReplayPending(false);
      else waiting = false;
      if (result?.ok) {
        if (payload.action === 'cancel_steering') {
          queued = false; queuedChars = 0; queuedCompact = false; lastQueuedText = ''; editMode = false;
          temporary('sent', 'Mensaje cancelado', 2200);
        } else if (payload.action === 'reprocess_last_tool') {
          temporary('sent', result.repairFeedbackDelivered
            ? 'Corrección enviada a la IA'
            : result.replayErrorDelivered ? 'Error enviado a la IA' : 'Tool reprocesada', 2600);
        } else if (payload.action === 'auto_continue_toggle'
            || payload.action === 'auto_continue_configure') {
          autoContinue = result.active === true;
          autoContinuePrompt = String(result.prompt || payload.prompt || autoContinuePrompt).trim()
            || 'Continúa con el trabajo.';
          paintAutoContinue();
          // El ACK de >> debe liberar el HUD de Adjuntar («Enviando…»).
          paint(queued ? (queuedCompact ? 'queued_compact' : 'queued') : 'idle');
          if (payload.action === 'auto_continue_configure') setFastOpen(false);
        } else if (payload.action === 'pause_next_tool') {
          temporary('sent', 'Próxima tool pausada', 2600);
        } else if (payload.action === 'resume_tool') {
          temporary('sent', 'Ciclo reanudado', 2200);
        } else if (payload.action === 'stop_generation') {
          temporary('sent', 'Generación detenida', 2200);
        } else if (payload.action === 'send_quick_prompt') {
          temporary('sent', 'Prompt enviado', 2200);
        } else if (payload.action === 'attach_next_tool' || payload.action === 'replace_steering') {
          if (payload.text) pushHistory(payload.text);
          if (textarea) textarea.value = '';
          editMode = false;
          setSteeringOpen(false);
          if (result.mode === 'sent_now') {
            // La conversación estaba libre (nada ejecutando, último mensaje sin
            // tool): en vez de guardar para una tool que no iba a llegar, ya se
            // mandó directo al chat como mensaje normal.
            queued = false; queuedChars = 0; queuedCompact = false; lastQueuedText = '';
            temporary('sent', 'Enviado al chat', 2600);
          } else if (steeringDeliveryPending) {
            // La entrega ocurrió antes del ACK: no reconstruir una cola que ya
            // fue consumida por el escritor. Una entrega confirmada también
            // debe liberar el estado waiting aunque el ACK llegue tarde o se
            // pierda, para que Adjuntar vuelva a estar disponible.
            waiting = false;
            queued = false;
            queuedChars = 0;
            queuedCompact = false;
            lastQueuedText = '';
            steeringDeliveryPending = null;
            temporary('sent', 'Enviado', 2600);
          } else {
            queued = true;
            queuedChars = Number(result.queuedChars || result.chars || 0);
            queuedCompact = false;
            lastQueuedText = String(payload.text || '').trim();
            paint('queued', `${Number(result.queuedChars || result.chars || 0).toLocaleString()} chars`);
            clearTimeout(resetTimer);
            resetTimer = setTimeout(() => { if (!disposed && queued && !waiting) { queuedCompact = true; paint('queued_compact'); } }, 3200);
          }
        }
      } else {
        temporary('error', result?.error || 'No se pudo completar');
      }
      resolveRequest?.(result || { ok: false, error: 'Respuesta vacía de Aurora' });
    }
    function onAck(event) {
      const data = event?.data;
      if (data?.type !== 'AURORA_VIGILIA_STEERING_ACK' || data.nonce !== payload.nonce) return;
      finish(data);
    }
    window.addEventListener('message', onAck);
    window.postMessage({
      type: 'AURORA_VIGILIA_STEERING', nonce: payload.nonce, action: payload.action,
      text: payload.text, prompt: payload.prompt, enabled: payload.enabled,
    }, '*');
    return completion;
  }

  function expandPromptTokens(text) {
    return String(text || '').replace(/\/([a-zA-Z0-9_]+)(?::([a-zA-Z0-9_]+))?/g, (full, first, second) => {
      const id = second ? `${first}:${second}` : first;
      const cmd = commands.find(c => c.id === id);
      return cmd && cmd.kind === 'prompt' ? (cmd.prompt || '') : full;
    });
  }

  function extractControls(text) {
    const controls = [];
    let limpio = String(text || '');
    const re = /@([a-zA-Z0-9_]+)/g;
    let m;
    while ((m = re.exec(limpio))) {
      const cmd = commands.find(c => c.id === m[1] && c.kind === 'control');
      if (cmd) controls.push(cmd);
    }
    limpio = limpio.replace(/@([a-zA-Z0-9_]+)/g, '').replace(/\s{2,}/g, ' ').trim();
    return { controls, text: limpio };
  }

  async function executeControls(controls) {
    for (const cmd of controls) {
      const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      await postWithAck({ action: cmd.action, nonce });
    }
  }

  function requestAttach() {
    if (disposed || waiting) return;
    const raw = readDraft();
    if (!raw) { temporary('error', 'Escribe una indicación primero', 2400); textarea?.focus(); return; }
    const expanded = expandPromptTokens(raw);
    const parsed = extractControls(expanded);
    const text = parsed.text || (parsed.controls.length ? '' : expanded.trim());
    if (parsed.controls.length && !text) {
      const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      postWithAck({ action: parsed.controls[0].action, nonce });
      return;
    }
    (async () => {
      if (parsed.controls.length) await executeControls(parsed.controls);
      const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const action = editMode ? 'replace_steering' : 'attach_next_tool';
      postWithAck({ action, nonce, text });
    })();
  }

  function requestCancel() {
    if (disposed || waiting || !queued) return;
    const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    postWithAck({ action: 'cancel_steering', nonce });
  }

  function requestGetSteering(callback) {
    if (disposed) return;
    const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const timeout = setTimeout(() => callback({ ok: false, error: 'Aurora no respondió' }), 5000);
    function onAck(event) {
      const data = event?.data;
      if (data?.type !== 'AURORA_VIGILIA_STEERING_ACK' || data.nonce !== nonce) return;
      window.removeEventListener('message', onAck);
      clearTimeout(timeout);
      callback(data);
    }
    window.addEventListener('message', onAck);
    window.postMessage({ type: 'AURORA_VIGILIA_STEERING', nonce, action: 'get_steering' }, '*');
  }

  function ensure() {
    globalThis.__auroraCircuito?.tick();
    if (disposed || host?.isConnected) return Boolean(host?.isConnected);
    if (!document.documentElement) return false;
    const previo = document.getElementById(HOST_ID);
    // Si otra generación del panel ya tiene su host montado (típico: una copia
    // huérfana que quedó viva tras recargar la extensión), NO se lo arrancamos.
    // Quitárselo dispara que su selfHeal lo vuelva a montar, nosotros al nuestro,
    // y las dos generaciones entran en una guerra de innerHTML que llena la RAM.
    // El watchdog de chrome.runtime.id desmonta a la huérfana en unos segundos.
    if (previo && previo.isConnected && previo !== host) return false;
    previo?.remove();
    host = document.createElement('div');
    host.id = HOST_ID;
    // --tone es el color de acento real de Aurora (llega por AURORA_THEME_TOKENS
    // desde background, ver applyTone más abajo). Como CSS custom property
    // atraviesa el shadow boundary por herencia, seteándola acá alcanza para
    // que todo el árbol de abajo (color-mix(in srgb, var(--tone) ...)) la vea.
    host.style.cssText = `all:initial;position:fixed;right:calc(8px + env(safe-area-inset-right,0px));left:auto;bottom:calc(72px + env(safe-area-inset-bottom,0px));top:auto;transform:none;z-index:2147483647;pointer-events:none;--tone:${accent};`;
    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<style>
      :host{all:initial}
      .root{position:relative;display:flex;flex-direction:column;align-items:flex-end;gap:6px;pointer-events:none;font:11px/1.35 ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif;color:#eeeaf5}
      button,textarea,input{box-sizing:border-box;font:inherit}
      .btn{display:flex;align-items:center;justify-content:center;width:27px;height:27px;padding:0;border:1px solid color-mix(in srgb, var(--tone) 55%, transparent);border-radius:8px;background:rgba(22,18,30,.94);color:var(--tone);cursor:pointer;pointer-events:auto;overflow:hidden;opacity:.6;transform:translateX(3px);transition:opacity .14s ease,transform .14s ease,background .14s ease,border-color .14s ease}
      .root:hover .btn,.btn:focus-visible,.btn[aria-expanded=true],.btn[data-active=true],.attach-btn:not([data-state=idle]){opacity:1;transform:translateX(0)}
      .btn:hover{border-color:var(--tone);background:color-mix(in srgb, var(--tone) 16%, rgba(22,18,30,.98))}
      .btn .ico{display:grid;place-items:center}
      .btn svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
      .label{display:none!important}
      .attach-btn[data-state=queued],.attach-btn[data-state=queued_compact],.attach-btn[data-state=sent]{border-color:var(--tone);color:var(--tone);background:color-mix(in srgb, var(--tone) 16%, rgba(22,18,30,.96))}
      .attach-btn[data-state=error]{border-color:rgba(248,113,113,.6);color:#fecaca;background:rgba(45,19,24,.97)}
      .attach-btn[data-state=waiting]{color:color-mix(in srgb, var(--tone) 55%, #fff)}
      .attach-btn:disabled{cursor:default}
      .continue-btn[data-active=true]{border-color:var(--tone);color:var(--tone);background:color-mix(in srgb, var(--tone) 20%, rgba(22,18,30,.96))}
      .panel{position:fixed;right:44px;bottom:calc(72px + env(safe-area-inset-bottom,0px));width:min(340px,calc(100vw - 66px));max-height:78vh;overflow-y:auto;padding:10px;border:1px solid color-mix(in srgb, var(--tone) 34%, transparent);border-radius:13px;background:linear-gradient(145deg,rgba(31,28,38,.985),rgba(15,13,21,.985));box-shadow:0 14px 38px rgba(0,0,0,.48),inset 0 1px rgba(255,255,255,.035);backdrop-filter:blur(14px);pointer-events:auto}
      .panel[hidden]{display:none}
      .tabs{display:flex;gap:5px;border-bottom:1px solid color-mix(in srgb, var(--tone) 16%, transparent);padding-bottom:7px;margin-bottom:8px}
      .tab{min-height:26px;padding:4px 9px;border:1px solid color-mix(in srgb, var(--tone) 16%, transparent);border-radius:7px;background:rgba(4,3,7,.3);color:#a79db4;cursor:pointer;font:10px/1.2 ui-sans-serif,system-ui,sans-serif}
      .tab.active{background:color-mix(in srgb, var(--tone) 18%, transparent);color:#f5f1fa}
      .tab-pane[hidden]{display:none}
      .eyebrow{margin:0 0 7px;color:#a79db4;font-size:9px;letter-spacing:.1em;text-transform:uppercase}
      .field{display:grid;grid-template-columns:minmax(0,1fr) 34px;gap:7px;align-items:end}
      textarea{display:block;width:100%;min-height:62px;max-height:150px;resize:vertical;padding:9px 10px;border:1px solid color-mix(in srgb, var(--tone) 25%, transparent);border-radius:9px;outline:none;background:rgba(4,3,7,.58);color:#f5f1fa;caret-color:var(--tone);line-height:1.4}
      textarea:focus{border-color:color-mix(in srgb, var(--tone) 68%, transparent);box-shadow:0 0 0 2px color-mix(in srgb, var(--tone) 10%, transparent)}textarea::placeholder{color:#746c80}
      .send{display:grid;place-items:center;width:34px;height:34px;border:1px solid rgba(52,211,153,.42);border-radius:9px;background:rgba(12,38,32,.96);color:#b7f7da;cursor:pointer}.send:hover{border-color:rgba(52,211,153,.75);background:rgba(15,53,43,.98)}
      .footer{display:flex;align-items:center;gap:8px;margin-top:6px}.hint{flex:1;color:#81778d;font-size:9px}.cancel{padding:2px 6px;border:0;border-radius:6px;background:rgba(248,113,113,.1);color:#fca5a5;cursor:pointer}.cancel[hidden]{display:none}
      .submenu{margin-top:8px;border-top:1px solid color-mix(in srgb, var(--tone) 16%, transparent);padding-top:7px;display:grid;gap:5px}
      .submenu button{display:flex;align-items:center;gap:7px;width:100%;min-height:26px;padding:4px 7px;border:1px solid color-mix(in srgb, var(--tone) 14%, transparent);border-radius:7px;background:rgba(4,3,7,.32);color:#cfc5de;cursor:pointer;text-align:left;font:10px/1.2 ui-sans-serif,system-ui,sans-serif}
      .submenu button:hover{background:color-mix(in srgb, var(--tone) 14%, transparent);color:#f5f1fa}
      .slash-menu{position:absolute;left:0;right:0;bottom:104px;max-height:170px;overflow:auto;padding:5px;border:1px solid color-mix(in srgb, var(--tone) 28%, transparent);border-radius:9px;background:rgba(15,13,21,.97);box-shadow:0 8px 24px rgba(0,0,0,.4);pointer-events:auto;z-index:3}
      .slash-menu[hidden]{display:none}
      .slash-item{display:flex;align-items:center;gap:7px;width:100%;min-height:28px;padding:5px 7px;border:0;border-radius:6px;background:transparent;color:#cfc5de;cursor:pointer;text-align:left;font:10px/1.2 ui-monospace,SFMono-Regular,Consolas,monospace}
      .slash-item.active,.slash-item:hover{background:color-mix(in srgb, var(--tone) 18%, transparent);color:#f5f1fa}
      .slash-id{min-width:110px;color:var(--tone)}.slash-label{color:#81778d}
      .section{margin-bottom:9px}.section-title{margin:0 0 5px;color:#a79db4;font-size:9px;letter-spacing:.1em;text-transform:uppercase}
      .controls-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
      .control-btn{min-height:30px;padding:6px 8px;border:1px solid color-mix(in srgb, var(--tone) 18%, transparent);border-radius:8px;background:rgba(4,3,7,.32);color:#d9cdfd;cursor:pointer;text-align:left;font:10px/1.2 ui-sans-serif,system-ui,sans-serif}
      .control-btn:hover{background:color-mix(in srgb, var(--tone) 16%, transparent)}
      .slider{display:flex;gap:5px;overflow-x:auto;padding-bottom:4px;scrollbar-width:thin;scrollbar-color:color-mix(in srgb, var(--tone) 30%, transparent) transparent}
      .slider::-webkit-scrollbar{height:4px}.slider::-webkit-scrollbar-thumb{background:color-mix(in srgb, var(--tone) 30%, transparent);border-radius:4px}
      .slider-item{flex:0 0 auto;min-height:28px;padding:5px 8px;border:1px solid color-mix(in srgb, var(--tone) 18%, transparent);border-radius:8px;background:rgba(4,3,7,.32);color:#d9cdfd;cursor:pointer;text-align:left;font:10px/1.2 ui-sans-serif,system-ui,sans-serif;white-space:nowrap}
      .slider-item:hover{background:color-mix(in srgb, var(--tone) 16%, transparent)}
      .custom-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px;margin-bottom:4px}
      .mini-btn{display:grid;place-items:center;width:28px;border:1px solid color-mix(in srgb, var(--tone) 18%, transparent);border-radius:6px;background:rgba(4,3,7,.3);color:#cfc5de;cursor:pointer}
      .history-list{margin-top:4px;max-height:170px;overflow:auto;display:grid;gap:4px}
      .history-row{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px}
      .history-item{display:block;width:100%;min-height:24px;padding:4px 6px;border:1px solid color-mix(in srgb, var(--tone) 12%, transparent);border-radius:6px;background:rgba(4,3,7,.3);color:#cfc5de;cursor:pointer;text-align:left;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font:10px/1.2 ui-sans-serif,system-ui,sans-serif}
      .history-copy{display:grid;place-items:center;width:26px;border:1px solid color-mix(in srgb, var(--tone) 18%, transparent);border-radius:6px;background:rgba(4,3,7,.3);color:#cfc5de;cursor:pointer}
      .history-empty{opacity:.55;border:1px dashed color-mix(in srgb, var(--tone) 20%, transparent);border-radius:8px;padding:8px;color:#81778d;text-align:center;font:10px/1.2 ui-sans-serif,system-ui,sans-serif}
      .btn[hidden]{display:none}
      .primer-btn[data-busy="true"]{opacity:1;cursor:progress}
      .terminal-btn{position:relative}
      .terminal-btn[data-running="true"]::after{content:'';position:absolute;top:3px;right:3px;width:6px;height:6px;border-radius:50%;background:#3ddc84;animation:cmd-pulse 1s ease-in-out infinite}
      @keyframes cmd-pulse{50%{opacity:.25}}
      .approval-panel{border-color:#c0574f}
      .approval-risk{margin:0 0 6px;color:#f0b4ae;font-size:11px}
      .approval-cmd{margin:0 0 8px;padding:6px 8px;max-height:140px;overflow:auto;white-space:pre-wrap;word-break:break-all;border-radius:6px;background:rgba(0,0,0,.35);color:#ece6f2;font:11px/1.4 ui-monospace,monospace}
      .approval-panel .controls-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
      .timing-panel .controls-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
      .timing-chip.active{border-color:var(--tone);color:#f5f1fa;background:color-mix(in srgb, var(--tone) 20%, transparent)}
      .timing-range{display:flex;align-items:center;gap:8px;margin-top:6px}
      .timing-range input[type=range]{flex:1;accent-color:var(--tone);background:transparent}
      .timing-range-value{min-width:30px;text-align:right;color:var(--tone);font-size:10px}
    </style>
    <div class="root">
      <div class="panel steering-panel" hidden>
        <div class="tabs">
          <button class="tab" data-tab="redactar">Redactar</button>
          <button class="tab" data-tab="avanzado">Avanzado</button>
          <button class="tab" data-tab="historial">Historial</button>
        </div>
        <div class="tab-pane" data-pane="redactar">
          <div class="eyebrow">Redactar</div>
          <div class="field"><textarea maxlength="12000" placeholder="Escribí una indicación. Usá / para prompts y @ para controles."></textarea><button class="send" type="button" title="Adjuntar · Enter" aria-label="Adjuntar a la próxima tool">↗</button></div>
          <div class="footer"><div class="hint">Enter adjunta · Shift+Enter crea una línea · / prompt · @ control</div><button class="cancel" type="button" hidden>Cancelar cola</button></div>
          <div class="submenu"><button data-sub="copy" type="button">⧉ Copiar texto</button></div>
          <div class="slash-menu" hidden></div>
        </div>
        <div class="tab-pane" data-pane="avanzado" hidden>
          <div class="section"><div class="section-title">Ciclo</div><div class="controls-grid">
            <button class="control-btn" data-control="pause">⏸ Pausar próxima tool</button>
            <button class="control-btn" data-control="resume">▶ Reanudar ciclo</button>
            <button class="control-btn" data-control="reprocess">↻ Reprocesar última</button>
            <button class="control-btn" data-control="stop">■ Detener generación</button>
          </div></div>
          <div class="section"><div class="section-title">Steering en cola</div><div data-queued-status></div><div class="controls-grid">
            <button class="control-btn" data-sub="copy_queue">⧉ Copiar cola</button>
            <button class="control-btn" data-sub="edit_queue">✎ Editar cola</button>
            <button class="control-btn" data-sub="replace_queue">↺ Reemplazar cola</button>
            <button class="control-btn" data-sub="stop_queue">■ Detener envío</button>
          </div></div>
        </div>
        <div class="tab-pane" data-pane="historial" hidden>
          <div class="eyebrow">Historial de prompts</div>
          <div class="history-list" data-history></div>
        </div>
      </div>
      <div class="panel fast-panel" hidden>
        <div class="eyebrow">Prompt Toolkit</div>
        <div class="section"><div class="section-title">Autocontinuar &gt;&gt;</div>
          <textarea data-auto-prompt maxlength="12000" rows="2" placeholder="Continúa con el trabajo."></textarea>
          <div class="footer"><div class="hint">Shift+clic en cualquier prompt también lo asigna a &gt;&gt;</div><button class="control-btn" data-auto-save type="button">Usar en &gt;&gt;</button></div>
        </div>
        <div class="section"><div class="section-title">Prompts simples</div><div class="slider" data-slider="simple"></div></div>
        <div class="section"><div class="section-title">Ciclos avanzados</div><div class="slider" data-slider="advanced"></div></div>
        <div class="section"><div class="section-title">Nuevo prompt</div>
          <input data-custom-label placeholder="Etiqueta" /><input data-custom-id placeholder="id (opcional)" /><textarea data-custom-prompt placeholder="Prompt completo" rows="2"></textarea>
          <div class="controls-grid"><button class="control-btn" data-custom-tier="simple">Simple</button><button class="control-btn" data-custom-tier="advanced">Avanzado</button></div>
          <button class="control-btn" data-custom-save>Guardar prompt</button>
          <div class="section-title">Personalizados</div><div data-custom-list></div>
        </div>
      </div>
      <div class="panel timing-panel" hidden>
        <div class="eyebrow">Retardo de entrega · esta tab</div>
        <div data-timing-body></div>
        <div class="footer"><div class="hint">"Global" usa el valor de Ajustes de Aurora. Se guarda en la base de datos.</div></div>
      </div>
      <div class="panel approval-panel" hidden role="alertdialog" aria-label="Aprobación requerida">
        <div class="eyebrow">Aprobación requerida</div>
        <div class="approval-risk" data-approval-risk></div>
        <pre class="approval-cmd" data-approval-cmd></pre>
        <div class="controls-grid">
          <button class="control-btn" type="button" data-approval="allow">Permitir</button>
          <button class="control-btn" type="button" data-approval="deny">Bloquear</button>
        </div>
      </div>
      <div class="panel hardware-panel" hidden>
        <div class="eyebrow">Hardware</div>
        <div data-hardware-body></div>
        <div class="footer"><div class="hint">Actualiza cada 2s mientras está abierto. Datos de /hardware.</div></div>
      </div>
      <button class="btn continue-btn" type="button" data-active="false" title="Activar autocontinuar (>> )" aria-label="Autocontinuar" aria-pressed="false"><span class="ico"><svg viewBox="0 0 24 24"><path d="m5 7 5 5-5 5"/><path d="m12 7 5 5-5 5"/></svg></span></button>
      <button class="btn replay-btn" type="button" title="Reprocesar última tool" aria-label="Reprocesar última tool"><span class="ico"><svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v5h-5"/></svg></span></button>
      <button class="btn fast-btn" type="button" title="Prompt rápido / avanzado" aria-label="Prompt rápido / avanzado"><span class="ico"><svg viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 9-12h-6l1-8z"/></svg></span></button>
      <button class="btn timing-btn" type="button" aria-expanded="false" title="Retardo de entrega de esta tab" aria-label="Retardo de entrega"><span class="ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span></button>
      <button class="btn hardware-btn" type="button" aria-expanded="false" title="Hardware: CPU/GPU/RAM" aria-label="Hardware"><span class="ico"><svg viewBox="0 0 24 24"><path d="M8 2h8v4h4v8h-4v8H8v-8H4V6h4V2z"/><circle cx="12" cy="12" r="2.5"/></svg></span></button>
      <button class="btn terminal-btn" type="button" title="Abrir terminal espejo (comandos de la IA)" aria-label="Abrir terminal espejo"><span class="ico"><svg viewBox="0 0 24 24"><path d="m4 17 6-6-6-6"/><path d="M12 19h8"/></svg></span></button>
      <button class="btn primer-btn" type="button" title="Copiar prompt agéntico" aria-label="Copiar prompt agéntico"><span class="ico"><svg viewBox="0 0 24 24"><path d="M8 3H7a2 2 0 0 0-2 2v5a2 2 0 0 1-2 2 2 2 0 0 1 2 2v5c0 1.1.9 2 2 2h1"/><path d="M16 21h1a2 2 0 0 0 2-2v-5c0-1.1.9-2 2-2a2 2 0 0 1-2-2V5a2 2 0 0 0-2-2h-1"/></svg></span></button>
      <button class="btn cancel-cmd-btn" type="button" hidden title="Cancelar el comando en ejecución" aria-label="Cancelar comando"><span class="ico"><svg viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></span></button>
      <button class="btn attach-btn" type="button" data-state="idle" aria-expanded="false" aria-label="Abrir Aurora steering"><span class="ico attach-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m21.4 11.6-8.9 8.9a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/></svg></span><span class="label attach-label"></span></button>
    </div>`;
    document.documentElement.appendChild(host);
    // Un evento de teclado dentro del shadow root burbujea (retargeted) hacia
    // el documento de la página real. Muchos proveedores (chatgpt, deepseek,
    // etc.) tienen su propio "si detecto una tecla y no vino de mi composer,
    // enfoco mi composer" -- sin cortar la propagación acá, escribir en
    // cualquier campo nuestro (redactar, autocontinuar, prompt nuevo) termina
    // tecleando en el chat de la IA en vez de quedarse en nuestro cuadro.
    for (const type of ['keydown', 'keyup', 'keypress', 'input', 'beforeinput']) {
      shadow.addEventListener(type, event => event.stopPropagation());
    }
    attachBtn = shadow.querySelector('.attach-btn');
    continueBtn = shadow.querySelector('.continue-btn');
    replayBtn = shadow.querySelector('.replay-btn');
    fastBtn = shadow.querySelector('.fast-btn');
    timingBtn = shadow.querySelector('.timing-btn');
    terminalBtn = shadow.querySelector('.terminal-btn');
    cancelCmdBtn = shadow.querySelector('.cancel-cmd-btn');
    steeringPanel = shadow.querySelector('.steering-panel');
    fastPanel = shadow.querySelector('.fast-panel');
    timingPanel = shadow.querySelector('.timing-panel');
    approvalPanel = shadow.querySelector('.approval-panel');
    textarea = shadow.querySelector('textarea');
    sendBtn = shadow.querySelector('.send');
    cancelBtn = shadow.querySelector('.cancel');
    historyEl = shadow.querySelector('[data-history]');
    simpleSlider = shadow.querySelector('[data-slider=simple]');
    advancedSlider = shadow.querySelector('[data-slider=advanced]');
    customListEl = shadow.querySelector('[data-custom-list]');
    autoPromptInput = shadow.querySelector('[data-auto-prompt]');

    attachBtn.addEventListener('click', () => toggleSteering('redactar'));
    continueBtn.addEventListener('click', async () => {
      if (waiting || autoTogglePending) return;
      ++autoStatusEpoch; // Un status antiguo no puede sobrescribir el ACK del botón.
      autoTogglePending = true;
      continueBtn.disabled = true;
      continueBtn.setAttribute('aria-busy', 'true');
      // Mantener la luz actual hasta recibir confirmación: nunca representar
      // OFF mientras el backend todavía pudiera enviar una continuación.
      const enabling = !autoContinue;
      if (enabling) { autoContinue = true; paintAutoContinue(); }
      const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      try {
        await postWithAck({
          action: 'auto_continue_toggle', nonce, enabled: enabling,
          prompt: String(autoPromptInput?.value || autoContinuePrompt),
        });
      } finally {
        autoTogglePending = false;
        continueBtn.disabled = false;
        continueBtn.setAttribute('aria-busy', 'false');
        requestAutoContinueStatus();
      }
    });
    replayBtn.addEventListener('click', () => { if (waiting || replayPending) return; const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`; postWithAck({ action: 'reprocess_last_tool', nonce }); });
    fastBtn.addEventListener('click', toggleFast);
    timingBtn.addEventListener('click', toggleTiming);
    cancelCmdBtn.addEventListener('click', () => {
      if (!runningCmd) return;
      chrome.runtime.sendMessage({ type: 'VIGILIA_CANCEL_REQUEST', requestId: runningCmd.requestId }, result => {
        void chrome.runtime.lastError;
        if (!result?.ok) temporary('error', 'No se pudo cancelar el comando', 2600);
      });
    });
    approvalPanel.querySelectorAll('[data-approval]').forEach(button => {
      button.addEventListener('click', () => decideApproval(button.dataset.approval));
    });
    terminalBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'VIGILIA_TERMINAL_MIRROR_OPEN' }, result => {
        void chrome.runtime.lastError;
        if (!result?.ok) temporary('error', 'No se pudo abrir la terminal', 2600);
      });
    });
    const primerBtn = shadow.querySelector('.primer-btn');
    primerBtn.addEventListener('click', () => {
      if (primerBtn.dataset.busy === 'true') return;
      primerBtn.dataset.busy = 'true';
      primerBtn.setAttribute('aria-busy', 'true');
      chrome.runtime.sendMessage({ type: 'VIGILIA_COPIAR_PROMPT_AGENTICO' }, result => {
        void chrome.runtime.lastError;
        primerBtn.dataset.busy = 'false';
        primerBtn.removeAttribute('aria-busy');
        if (result?.ok) temporary('sent', `Prompt agéntico copiado (${result.chars} caracteres)`, 2200);
        else temporary('error', result?.error || 'No se pudo copiar el prompt agéntico', 3200);
      });
    });
    sendBtn.addEventListener('click', requestAttach);
    cancelBtn.addEventListener('click', requestCancel);
    shadow.querySelector('[data-auto-save]')?.addEventListener('click', () => {
      requestConfigureAutoContinue(autoPromptInput?.value);
    });
    // Guardar al salir del campo: el prompt custom no se pierde aunque no se
    // toque "Usar en >>" ni el toggle. El backend lo persiste en la DB.
    autoPromptInput?.addEventListener('change', () => {
      const val = String(autoPromptInput.value || '').trim();
      if (val && val !== autoContinuePrompt) requestConfigureAutoContinue(val);
    });
    shadow.querySelector('[data-sub=copy]').addEventListener('click', async () => {
      const text = readDraft();
      if (!text) { temporary('error', 'No hay texto para copiar', 2000); return; }
      try { await navigator.clipboard.writeText(text); } catch (_) { temporary('error', 'No se pudo copiar', 2000); return; }
      temporary('sent', 'Texto copiado', 1600);
    });
    textarea.addEventListener('keydown', event => {
      if (event.key === 'Escape') { event.preventDefault(); if (slashOpen) closeSlash(); else setSteeringOpen(false); return; }
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); requestAttach(); }
      if (slashOpen && event.key === 'ArrowDown') { event.preventDefault(); slashIndex = Math.min(slashIndex + 1, slashItems.length - 1); renderSlash(); }
      if (slashOpen && event.key === 'ArrowUp') { event.preventDefault(); slashIndex = Math.max(slashIndex - 1, 0); renderSlash(); }
      if (slashOpen && event.key === 'Tab') { event.preventDefault(); if (slashItems[slashIndex]) chooseSlash(slashItems[slashIndex]); }
    });
    textarea.addEventListener('input', updateSlashMenu);
    textarea.addEventListener('focus', armarFocoGuard);
    shadow.querySelectorAll('[data-tab]').forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.tab)));
    shadow.querySelectorAll('[data-control]').forEach(btn => {
      btn.addEventListener('click', () => {
        const map = { pause: 'pause_next_tool', resume: 'resume_tool', reprocess: 'reprocess_last_tool', stop: 'stop_generation' };
        if (btn.dataset.control === 'reprocess' && (waiting || replayPending)) return;
        const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        postWithAck({ action: map[btn.dataset.control], nonce });
      });
    });
    shadow.querySelectorAll('[data-sub]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.sub;
        if (action === 'copy_queue') {
          requestGetSteering(async res => {
            const text = String(res.queuedText || '');
            if (!text) { temporary('error', 'No hay mensaje en cola', 2200); return; }
            try { await navigator.clipboard.writeText(text); } catch (_) { temporary('error', 'No se pudo copiar', 2200); return; }
            temporary('sent', 'Texto copiado', 1800);
          });
        } else if (action === 'edit_queue') {
          requestGetSteering(res => {
            const text = String(res.queuedText || '');
            if (!text) { temporary('error', 'No hay mensaje en cola', 2200); return; }
            editMode = true; lastQueuedText = text; textarea.value = text; setTab('redactar'); textarea?.focus();
          });
        } else if (action === 'replace_queue') {
          const text = readDraft();
          if (!text) { temporary('error', 'Escribe el nuevo mensaje en Redactar', 2400); return; }
          const nonce = `steering-ui-${Date.now()}-${Math.random().toString(36).slice(2)}`;
          postWithAck({ action: 'replace_steering', nonce, text });
        } else if (action === 'stop_queue') {
          requestCancel();
        }
      });
    });
    shadow.querySelector('[data-custom-save]')?.addEventListener('click', () => {
      const label = String(shadow.querySelector('[data-custom-label]')?.value || '').trim();
      const prompt = String(shadow.querySelector('[data-custom-prompt]')?.value || '').trim();
      const idInput = String(shadow.querySelector('[data-custom-id]')?.value || '').trim()
        .replace(/^\//, '').toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');
      const tier = [...shadow.querySelectorAll('[data-custom-tier]')].find(b => b.classList.contains('active'))?.dataset.customTier || 'simple';
      if (!label || !prompt) { temporary('error', 'Completá etiqueta y prompt', 2400); return; }
      if (idInput && commands.some(c => c.id === idInput)) { temporary('error', `Ya existe ${idInput}`, 2200); return; }
      requestPrompts('save', { id: idInput || null, nombre: label, contenido: prompt, categoria: tier }, res => {
        if (!res?.ok) { temporary('error', res?.error || 'No se pudo guardar', 2600); return; }
        shadow.querySelector('[data-custom-label]').value = '';
        shadow.querySelector('[data-custom-id]').value = '';
        shadow.querySelector('[data-custom-prompt]').value = '';
        temporary('sent', 'Prompt guardado en la biblioteca', 2200);
        loadSteeringPrompts();
      });
    });
    shadow.querySelectorAll('[data-custom-tier]').forEach(btn => btn.addEventListener('click', () => {
      shadow.querySelectorAll('[data-custom-tier]').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
    }));
    renderSliders(); renderHistory(); setSteeringOpen(false); setFastOpen(false);
    if (timingPanel) timingPanel.hidden = true;
    paint(queued ? 'queued' : 'idle'); paintAutoContinue();
    if (!autoStatusRequested) {
      autoStatusRequested = true;
      setTimeout(requestAutoContinueStatus, 0);
    }
    setTimeout(loadSteeringPrompts, 0);
    return true;
  }

  function applyTone() {
    host?.style.setProperty('--tone', accent || DEFAULT_ACCENT);
  }

  // Mismo mensaje que ya recibe el indicador "Aurora ejecutando" (background
  // lo hace broadcast a chatgpt/gemini/deepseek/kimi cuando cambia el acento
  // en Settings). Antes de esto los 4 botones (>>, reprocesar, prompt rápido,
  // adjuntar) quedaban con el violeta hardcodeado de siempre, sin relación
  // con el tema real de Aurora.
  function onThemeMessage(message) {
    if (message?.type !== 'AURORA_THEME_TOKENS' && message?.type !== 'AURORA_THEME_CHANGED') return undefined;
    if (message.tokens?.accent) accent = String(message.tokens.accent);
    applyTone();
    return undefined;
  }
  function onThemeWindowMessage(event) {
    if (event.data?.type !== 'AURORA_THEME_TOKENS' && event.data?.type !== 'AURORA_THEME_CHANGED') return;
    if (event.data.tokens?.accent) accent = String(event.data.tokens.accent);
    applyTone();
  }

  function onProgress(message) {
    if (message?.type !== 'AURORA_AGENTIC_PROGRESS') return false;
    if (message.phase === 'approval') showApproval(message.detail?.approval);
    trackCommand(message);
    // Mientras Aurora escribe el resultado en el composer del proveedor el foco
    // es suyo: no pelearlo. La guarda se reactiva sola en cuanto el sitio pasa
    // a "esperando al modelo" y de ahí en adelante.
    if (message.phase === 'delivering' || message.phase === 'restoring') {
      focoGuardPausaHasta = Date.now() + 12000;
    } else if (['submitted', 'delivered', 'error', 'cancelled'].includes(message.phase)) {
      focoGuardPausaHasta = 0;
    }
    if (message.detail?.steeringAttached === true) {
      const deliveredChars = Number(message.detail?.steeringChars || 0);
      if (queued) {
        queuedChars = Math.max(0, queuedChars - (deliveredChars || queuedChars));
        queued = queuedChars > 0;
        queuedCompact = false;
        waiting = false;
        if (queued) paint('queued', `${queuedChars.toLocaleString()} chars`);
        else temporary('sent', '', 3200);
      } else {
        // El escritor consumió el steering antes de que llegara el ACK de la UI.
        // La entrega ya está confirmada: no mantener el botón bloqueado esperando
        // un ACK que puede llegar tarde o no llegar.
        waiting = false;
        steeringDeliveryPending = { chars: deliveredChars, id: message.detail?.id || null };
        paint('sent');
      }
    }
    return false;
  }

  // La tira está fija en una esquina — no se ancla a nada del proveedor. No
  // hay que re-posicionarla en cada scroll del chat (que dispara decenas de
  // veces por segundo mientras la IA stremea y hacía "parpadear" el panel).
  // Sólo importa un cambio real de tamaño de viewport.
  const onResize = () => position();
  const onPointerDown = event => {
    if (!event.isTrusted) return;
    const fuera = host && event.target !== host && !host.contains?.(event.target);
    if (fuera) soltarFocoGuard();
    if (anyPanelOpen() && fuera) {
      setSteeringOpen(false); setFastOpen(false);
    }
  };

  function dispose() {
    disposed = true;
    clearTimeout(resetTimer);
    clearInterval(runTimer);
    try { selfHeal?.disconnect(); } catch (_) {}
    document.removeEventListener('DOMContentLoaded', bootstrap);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('focusin', onDocFocusIn, true);
    soltarFocoGuard();
    window.removeEventListener('message', onLocalProgress);
    window.removeEventListener('message', onThemeWindowMessage);
    try { chrome.runtime.onMessage.removeListener(onProgress); } catch (_) {}
    try { chrome.runtime.onMessage.removeListener(onThemeMessage); } catch (_) {}
    try { host?.remove(); } catch (_) {}
    host = null; shadow = null; attachBtn = null; continueBtn = null; replayBtn = null; fastBtn = null; timingBtn = null; terminalBtn = null; steeringPanel = null; fastPanel = null; timingPanel = null; approvalPanel = null; textarea = null; sendBtn = null; cancelBtn = null; historyEl = null; simpleSlider = null; advancedSlider = null; customListEl = null; autoPromptInput = null;
  }

  const bootstrap = () => { ensure(); position(); };
  // Auto-reparación sin polling: si el proveedor re-monta el árbol y se lleva
  // el host, se vuelve a inyectar. No corre en cada mutación del stream —
  // ensure() sale al toque si el host sigue conectado.
  let selfHeal = null;
  if (document.documentElement) {
    bootstrap();
    if (typeof MutationObserver === 'function') {
      selfHeal = new MutationObserver(() => {
        if (disposed || host?.isConnected) return;
        // Sólo re-montar si NO hay ningún host en el DOM. Si existe uno (nuestro
        // o de otra generación) no competimos: evita el bucle remove/append
        // entre generaciones que dispara la RAM al recargar la extensión.
        if (document.getElementById(HOST_ID)) return;
        bootstrap();
      });
      selfHeal.observe(document.documentElement, { childList: true });
    }
  } else {
    document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
  }
  window.addEventListener('resize', onResize, { passive: true });
  document.addEventListener('pointerdown', onPointerDown, true);
  document.addEventListener('focusin', onDocFocusIn, true);
  const onLocalProgress = event => {
    if (event.source !== window || event.data?.type !== 'AURORA_VIGILIA_PROGRESS_EVENT') return;
    onProgress(event.data.payload);
  };
  window.addEventListener('message', onLocalProgress);
  window.addEventListener('message', onThemeWindowMessage);
  chrome.runtime.onMessage.addListener(onProgress);
  try { chrome.runtime.onMessage.addListener(onThemeMessage); } catch (_) {}
  globalThis.__auroraSteeringControl = {
    build: BUILD, dispose, position,
    snapshot: () => ({ queued, queuedChars, queuedCompact, waiting, replayPending, autoContinue, autoContinuePrompt, activeTab, openPanel: anyPanelOpen(), text: readDraft(), editMode, history: [...history], commands }),
  };
  globalThis.__auroraCircuito?.registrar(dispose);

  // Tras "Recargar extensión" el mundo ISOLATED viejo queda huérfano: chrome.runtime.id
  // pasa a undefined pero sus listeners y el MutationObserver de selfHeal siguen vivos.
  // La guardia de ensure()/selfHeal ya evita la guerra por el host; esto además
  // suelta los listeners y el observer de la generación muerta.
  const orphanWatch = setInterval(() => {
    if (disposed) { clearInterval(orphanWatch); return; }
    if (!chrome.runtime?.id) { clearInterval(orphanWatch); dispose(); }
  }, 3000);
})();
