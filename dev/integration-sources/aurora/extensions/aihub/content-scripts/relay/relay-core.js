function startAuroraRelayCore(injectedAdapter) {
  const esTop = window.top === window;
  const padre = location.ancestorOrigins?.[0] || '';
  if (!esTop && !/^chrome-extension:|^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(padre)) return;
  const RELAY_BUILD = '2026-08-11.10-steering-keystroke-rescue';
  if (globalThis.__auroraCircuitoDisparado) return;
  if (globalThis.__auroraCloudRelayActive) return;
  globalThis.__auroraCloudRelayActive = RELAY_BUILD;
  const relayV2 = globalThis.__auroraRelayV2;
  const providerAdapter = relayV2?.validateProviderAdapter(injectedAdapter || relayV2?.findProvider?.(location));
  if (!providerAdapter) throw new Error('Relay Core inició sin Provider Adapter válido.');
  const observe = providerAdapter.observe;
  const act = providerAdapter.act;
  const policies = providerAdapter.policies || {};
  document.documentElement.dataset.auroraCloudRelayAdapter = providerAdapter.id;

  let relayContext = Object.freeze({
    surface: esTop ? 'tab' : 'embedded-unknown',
    surfaceInstanceId: null,
    paneId: null,
    channelId: null,
    role: null,
    runId: null,
    mode: esTop ? 'top-level' : 'embedded',
    providerId: providerAdapter.id,
    boundAt: Date.now(),
  });
  const cleanContextValue = (value, max = 160) => value == null ? null : String(value).slice(0, max);
  const publishRelayContext = () => {
    document.documentElement.dataset.auroraRelaySurfaceContext = JSON.stringify(relayContext);
    return relayContext;
  };
  const bindRelayContext = input => {
    if (!input || typeof input !== 'object') return false;
    const surface = cleanContextValue(input.surface || (esTop ? 'tab' : 'embedded-unknown'), 64);
    const surfaceInstanceId = cleanContextValue(input.surfaceInstanceId);
    const paneId = cleanContextValue(input.paneId, 80);
    const channelId = cleanContextValue(input.channelId || (surfaceInstanceId && paneId ? `${surfaceInstanceId}:${paneId}` : null), 240);
    relayContext = Object.freeze({
      surface, surfaceInstanceId, paneId, channelId,
      role: cleanContextValue(input.role, 80),
      runId: cleanContextValue(input.runId, 160),
      mode: esTop ? 'top-level' : 'embedded',
      providerId: providerAdapter.id,
      boundAt: Date.now(),
    });
    publishRelayContext();
    return true;
  };
  publishRelayContext();
  globalThis.__auroraRelaySurfaceContext = () => ({ ...relayContext });
  window.addEventListener('message', event => {
    if (event.data?.type !== 'AURORA_RELAY_BIND') return;
    if (!esTop && event.source !== window.parent) return;
    if (esTop) return;
    if (!bindRelayContext(event.data.context)) return;
    try {
      window.parent.postMessage({ type: 'AURORA_RELAY_BOUND', context: relayContext }, '*');
    } catch (_) {}
  });

  // Con varios panes Cloud apilados en foco (mismo rect, sólo el activo
  // arriba por z-index), el pane no-activo da document.hidden=true igual
  // que si fuera una pestaña de verdad minimizada — aunque siga
  // completamente renderizado, sólo tapado. proveedorOculto() usaba eso
  // para pausar la detección de "ya terminó de responder"; en un loop
  // agéntico de varias vueltas, la ventana entre respuesta-con-tool y
  // próximo-prompt (mientras Aurora ejecuta la tool, puede tardar minutos)
  // coincidía justo con ese document.hidden=true si el usuario ya había
  // cambiado de pane — el ciclo se quedaba esperando una resolución que
  // nunca llegaba. Aurora avisa acá cuando hay un loop corriendo para este
  // pane, para toda la corrida, no sólo un ask puntual.
  window.addEventListener('message', event => {
    if (event.data?.type !== 'AURORA_CLOUD_RUN_ACTIVE') return;
    document.documentElement.dataset.auroraCloudRunActive = event.data.activo ? '1' : '0';
  });

  const cloudTrace = window.__auroraCloudTrace = [];
  const trace = (fase, detail = {}) => {
    globalThis.__auroraCircuito?.tick();
    const entry = { ts: Date.now(), fase, ...detail };
    cloudTrace.push(entry);
    if (cloudTrace.length > 200) cloudTrace.splice(0, cloudTrace.length - 200);
    try { window.parent.postMessage({ type: 'AURORA_CLOUD_STATUS', entry }, '*'); } catch (_) {}
  };
  trace('relay_loaded', { relayBuild: RELAY_BUILD, host: location.hostname });

  function crearCoalescedorSinRaf(callback, minMs = 100) {
    const intervalo = Number.isFinite(Number(minMs)) ? Math.max(0, Number(minMs)) : 0;
    let timer = null, ultima = Number.NEGATIVE_INFINITY, cancelado = false;
    const ejecutar = () => {
      timer = null;
      if (cancelado) return;
      ultima = Date.now();
      callback();
    };
    return Object.freeze({
      schedule() {
        if (cancelado) return;
        const espera = Math.max(0, intervalo - (Date.now() - ultima));
        if (!espera) ejecutar();
        else if (timer === null) timer = setTimeout(ejecutar, espera);
      },
      cancel() {
        cancelado = true;
        if (timer !== null) clearTimeout(timer);
        timer = null;
      },
    });
  }

  function crearLatchAsincronoPorId(maxEntries = 512) {
    const limite = Math.max(1, Number(maxEntries) || 512);
    const entries = new Map();
    let hits = 0, runs = 0;
    const recortar = () => {
      if (entries.size <= limite) return;
      for (const [key, entry] of entries) {
        if (entries.size <= limite) break;
        if (entry.settled) entries.delete(key);
      }
    };
    return Object.freeze({
      run(requestId, task) {
        const key = String(requestId || '').trim();
        if (!key) return Promise.resolve().then(task);
        const existing = entries.get(key);
        if (existing) { hits++; return existing.promise; }
        runs++;
        const entry = { settled: false, promise: null };
        entry.promise = Promise.resolve().then(task).then(result => {
          entry.settled = true;
          if (result?.retryableBeforeSubmit) entries.delete(key);
          recortar();
          return result;
        }, error => {
          entry.settled = true;
          entries.delete(key);
          throw error;
        });
        entries.set(key, entry);
        recortar();
        return entry.promise;
      },
      stats: () => ({ entries: entries.size, hits, runs }),
    });
  }

  const userTurns = () => observe.getUserTurnCount();
  const getInput = () => observe.getInput();
  const getSend = () => observe.getSendControl?.({ visible: true }) || null;
  const getStop = () => observe.getStopControl?.() || null;
  const imgsGeneradas = () => observe.getGeneratedImages?.() || [];
  const imgSrcsPresentes = () => observe.getGeneratedImageSources?.() || [];
  const imagenPendiente = () => Boolean(observe.isGeneratedImagePending?.());

  const WORKING = 'AURORA_WORKING';

  async function injectText(el, text) {
    // Los adapters por proveedor llaman input.focus() dentro de insertText
    // para que React registre el cambio — pero eso roba el foco real de
    // pantalla en cada entrega automática (el usuario puede estar en otra
    // pestaña/app). window.__auroraPreserveFocus les avisa que lo salten;
    // restoreHostFocus (ya gateado por lease) es quien decide si corresponde
    // devolver la atención a Aurora después.
    window.__auroraPreserveFocus = (window.__auroraPreserveFocus || 0) + 1;
    try {
      if (!await act.insertText(el, text)) throw new Error('El Provider Adapter rechazó insertText.');
    } finally {
      window.__auroraPreserveFocus = Math.max(0, (window.__auroraPreserveFocus || 0) - 1);
    }
  }

  async function settleInsertedText() {
    const configured = Number(policies.inputSettleMs);
    const waitMs = Number.isFinite(configured) ? Math.max(0, Math.min(1000, configured)) : 120;
    if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
    else await Promise.resolve();
    return waitMs;
  }

  const textAttachmentCount = el => {
    const value = Number(observe.getTextAttachmentCount?.(el) || 0);
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  };

  async function rejectConvertedTextAttachment(el, baseline, requestId) {
    const current = textAttachmentCount(el);
    if (current <= baseline) return { ok: true, clean: true };
    let removed = 0;
    try {
      removed = Number(await act.removeUnexpectedTextAttachments?.(el, { baseline })) || 0;
    } catch (_) {}
    if (removed) await new Promise(resolve => setTimeout(resolve, 50));
    const remaining = textAttachmentCount(el);
    trace('text_attachment_rejected', {
      requestId: requestId || null, baseline, current, removed, remaining,
    });
    return { ok: false, clean: remaining <= baseline };
  }

  const textoInput = el => (el ? (el.innerText ?? el.value ?? '') : '').trim();

  const getSendAny = () => observe.getSendControl?.({ visible: false }) || null;

  function dispararEnter(el) {
    for (const type of ['keydown', 'keyup']) {
      el.dispatchEvent(new KeyboardEvent(type, {
        key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true,
      }));
    }
  }

  async function enviarVerificado(el, largoPrompt, cancelToken, userCountBefore = 0, options = {}) {
    const stopConfirmsSubmit = Boolean(policies.stopConfirmsSubmit ?? policies.authoritativeStop);
    const requireUserTurn = !!options.requireUserTurn;
    const preserveAuroraFocus = Boolean(options.preserveAuroraFocus);
    const userCount = userTurns;
    const baselineCount = Math.max(Number(userCountBefore) || 0, userCount());
    const baselineUserIds = new Set((observe.getUserTurns?.() || []).map(turn => observe.getTurnId?.(turn)).filter(Boolean));
    const assistantBefore = observe.getAssistantTurns?.() || [];
    const baselineAssistantCount = assistantBefore.length;
    const baselineAssistantIds = new Set(assistantBefore.map(turn => observe.getTurnId?.(turn)).filter(Boolean));
    const stopBeforeSubmit = Boolean(getStop());
    const configuredMaxAttempts = Number(policies.maxSubmitAttempts);
    const maxAttempts = Number.isFinite(configuredMaxAttempts) && configuredMaxAttempts > 0
      ? Math.floor(configuredMaxAttempts)
      : Number.POSITIVE_INFINITY;
    const retryRetainedComposerOnce = Boolean(policies.retryRetainedComposerOnce);
    let retainedRecoveryUsed = false;
    const retainedUnsubmitted = () => {
      const input = getInput() || el;
      return retryRetainedComposerOnce
        && String(input?.innerText ?? input?.value ?? '').trim().length > 0
        && Boolean(getSendAny())
        && !turnoConfirmado()
        && !respuestaConfirmada()
        && !stopNuevo();
    };
    const configuredRetryMs = Number(policies.submitRetryMs);
    const retryMs = Number.isFinite(configuredRetryMs)
      ? Math.max(180, Math.min(5000, configuredRetryMs))
      : 500;
    const turnoConfirmado = () => userCount() > baselineCount
      || Boolean(observe.getNewUserTurnIds?.(baselineUserIds)?.length);
    const respuestaConfirmada = () => {
      const turns = observe.getAssistantTurns?.() || [];
      if (turns.length > baselineAssistantCount) return true;
      return turns.some(turn => {
        const id = observe.getTurnId?.(turn);
        return id && !baselineAssistantIds.has(id);
      });
    };
    const stopNuevo = () => stopConfirmsSubmit && !stopBeforeSubmit && Boolean(getStop());
    const confirmacionDom = () => turnoConfirmado() || respuestaConfirmada();
    const aceptado = () => confirmacionDom() || stopNuevo();
    const esperarHasta = (predicate, ms) => new Promise(resolve => {
      let done = false;
      let to = null;
      const finish = value => {
        if (done) return;
        done = true;
        obs.disconnect();
        if (to !== null) clearTimeout(to);
        resolve(Boolean(value));
      };
      const check = () => {
        if (cancelToken?.cancelled) finish(false);
        else if (predicate()) finish(true);
      };
      const obs = new MutationObserver(check);
      obs.observe(document.body, { childList: true, subtree: true, attributes: true });
      to = setTimeout(() => finish(predicate()), Math.max(0, ms));
      check();
    });
    const configuredMinConfirmMs = Number(policies.minSubmitConfirmMs);
    const minConfirmMs = Number.isFinite(configuredMinConfirmMs)
      ? Math.max(500, Math.min(30000, configuredMinConfirmMs))
      : 30000;
    const configuredConfirmMs = Number(policies.submitConfirmTimeoutMs);
    const confirmMs = Number.isFinite(configuredConfirmMs)
      ? Math.max(minConfirmMs, Math.min(180000, configuredConfirmMs))
      : 60000;
    const deadline = Date.now() + confirmMs;
    let intentos = 0;
    const configuredSendReadyWaitMs = Number(policies.sendReadyWaitMs);
    const sendReadyWaitMs = Number.isFinite(configuredSendReadyWaitMs)
      ? Math.max(0, Math.min(5000, configuredSendReadyWaitMs))
      : 2500;
    if (largoPrompt > 0 && !getSendAny() && sendReadyWaitMs > 0) {
      await esperarHasta(
        () => Boolean(getSendAny()),
        Math.min(sendReadyWaitMs, Math.max(0, deadline - Date.now())),
      );
    }
    while (Date.now() < deadline) {
      if (cancelToken?.cancelled) return false;
      if (turnoConfirmado() || respuestaConfirmada()) return true;
      if (!requireUserTurn && stopNuevo()) return true;
      const input = getInput() || el;
      if (confirmacionDom() || (!requireUserTurn && stopNuevo())) return true;
      if (intentos >= maxAttempts) {
        if (!retainedRecoveryUsed && retainedUnsubmitted()) {
          retainedRecoveryUsed = true;
          trace('submit_recovery_retained_composer', {
            requestId: options.requestId || null, previousAttempts: intentos, promptLen: largoPrompt,
          });
        } else {
          if (retryRetainedComposerOnce && !retainedRecoveryUsed) {
            await esperarHasta(aceptado, Math.max(0, deadline - Date.now()));
            if (turnoConfirmado() || respuestaConfirmada() || (!requireUserTurn && stopNuevo())) continue;
          }
          break;
        }
      }
      intentos++;
      trace('submit_attempt', { requestId: options.requestId || null, attempt: intentos, promptLen: largoPrompt });
      let adapterDispatched = Boolean(act.submit(input));
      if (!adapterDispatched) {
        const btn = getSendAny();
        if (btn) { btn.click(); adapterDispatched = true; }
        else { dispararEnter(input); adapterDispatched = true; }
      }
      try { options.restoreHostFocus?.('submit-dispatched'); } catch (_) {}
      if (intentos === 1 && adapterDispatched) {
        globalThis.__auroraProviderLifecycle?.notifySubmit?.('verified_transport');
      }
      if (policies.dispatchConfirmsSubmit) {
        trace('submit_accepted', { requestId: options.requestId || null, attempt: intentos, signal: 'dispatch' });
        return true;
      }
      const probingRetainedRecovery = retryRetainedComposerOnce
        && !retainedRecoveryUsed && intentos >= maxAttempts;
      const espera = probingRetainedRecovery
        ? Math.min(800, retryMs)
        : (intentos >= maxAttempts
          ? Math.max(0, deadline - Date.now())
          : (intentos === 1 ? Math.min(500, retryMs) : retryMs));
      await esperarHasta(aceptado, espera);
      if (cancelToken?.cancelled) return false;
      if (turnoConfirmado()) {
        trace('submit_confirmed', { requestId: options.requestId || null, attempt: intentos, signal: 'user_turn' });
        return true;
      }
      if (respuestaConfirmada()) {
        trace('submit_confirmed', { requestId: options.requestId || null, attempt: intentos, signal: 'assistant_turn' });
        return true;
      }
      if (stopNuevo()) {
        trace('submit_accepted', { requestId: options.requestId || null, attempt: intentos, signal: 'stop' });
        if (!requireUserTurn) return true;
        await esperarHasta(confirmacionDom, Math.max(0, deadline - Date.now()));
        if (turnoConfirmado()) {
          trace('submit_confirmed', { requestId: options.requestId || null, attempt: intentos, signal: 'user_turn_after_stop' });
          return true;
        }
        if (respuestaConfirmada()) {
          trace('submit_confirmed', { requestId: options.requestId || null, attempt: intentos, signal: 'assistant_turn_after_stop' });
          return true;
        }
        return false;
      }
    }
    trace('submit_unconfirmed', { requestId: options.requestId || null, attempts: intentos, promptLen: largoPrompt });
    return false;
  }

  function domToMarkdown(root) {
    if (!root) return '';
    const out = [];
    function walk(node) {
      if (node.nodeType === Node.TEXT_NODE) { out.push(node.textContent); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const tag = node.tagName.toLowerCase();
      if (tag === 'button' || tag === 'script' || tag === 'style' || node.getAttribute('aria-hidden') === 'true') return;
      const customCodeBlock = observe.isCodeBlock?.(node) === true;
      if (tag === 'pre' || customCodeBlock) {
        const code = node.querySelector('pre code, code');
        const pre = tag === 'pre' ? node : node.querySelector('pre');
        const target = code || pre || node;
        const m = String(target.className || '').match(/language-([\w+#-]+)/i);
        const lang = m ? m[1] : (observe.detectCodeLang?.(node) || '');
        const txt = (relayV2?.utils?.readConfiguredCodeBlock?.(node, providerAdapter.codeBlock)
          || target.innerText || target.textContent || '').replace(/\n+$/, '');
        out.push('\n\n```' + lang + '\n' + txt + '\n```\n\n'); return;
      }
      if (tag === 'code') { out.push('`' + (node.innerText || node.textContent || '') + '`'); return; }
      const h = { h1: '\n\n# ', h2: '\n\n## ', h3: '\n\n### ', h4: '\n\n#### ', h5: '\n\n##### ', h6: '\n\n###### ' }[tag];
      if (h) { out.push(h); node.childNodes.forEach(walk); out.push('\n\n'); return; }
      if (tag === 'p' || tag === 'div') { node.childNodes.forEach(walk); out.push('\n\n'); return; }
      if (tag === 'br') { out.push('\n'); return; }
      if (tag === 'hr') { out.push('\n\n---\n\n'); return; }
      if (tag === 'strong' || tag === 'b') { out.push('**'); node.childNodes.forEach(walk); out.push('**'); return; }
      if (tag === 'em' || tag === 'i') { out.push('*'); node.childNodes.forEach(walk); out.push('*'); return; }
      if (tag === 'a') { out.push('['); node.childNodes.forEach(walk); out.push('](' + (node.getAttribute('href') || '') + ')'); return; }
      if (tag === 'ul' || tag === 'ol') {
        out.push('\n'); const ordered = tag === 'ol'; let i = 1;
        for (const li of node.children) {
          if (li.tagName?.toLowerCase() !== 'li') continue;
          out.push(ordered ? `${i}. ` : '- ');
          for (const child of li.childNodes) {
            if (child.nodeType === Node.TEXT_NODE && !child.textContent?.trim()) continue;
            const childTag = child.nodeType === Node.ELEMENT_NODE
              ? child.tagName.toLowerCase() : '';
            if (childTag === 'p' || childTag === 'div') child.childNodes.forEach(walk);
            else walk(child);
          }
          out.push('\n'); i++;
        }
        out.push('\n'); return;
      }
      node.childNodes.forEach(walk);
    }
    walk(root);
    const md = out.join('').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+\n/g, '\n').trim();
    const lineas = md.split('\n');
    let contador = 0, dentroDeLista = false;
    for (let idx = 0; idx < lineas.length; idx++) {
      const m = lineas[idx].match(/^(\s*)(\d+)\.(\s+)/);
      if (m) {
        contador = dentroDeLista ? contador + 1 : 1;
        dentroDeLista = true;
        lineas[idx] = lineas[idx].replace(/^(\s*)(\d+)\.(\s+)/, `${m[1]}${contador}.${m[3]}`);
        continue;
      }
      if (dentroDeLista && (/^\s*#{1,6}\s/.test(lineas[idx]) || /^\s*[-*•]\s/.test(lineas[idx]))) dentroDeLista = false;
    }
    return lineas.join('\n');
  }

  function contenedores() {
    return observe.getAssistantTurns?.() || [];
  }
  const nodoTexto = c => {
    return observe.getTextNode?.(c) || c;
  };
  const textOf = c => observe.readAssistant(c);
  const idContainer = c => observe.getTurnId?.(c) || '';
  const estaCompleto = c => Boolean(observe.isComplete?.(c));
  const norm = t => (t || '').replace(/\s+/g, ' ').trim();
  const generando = () => Boolean(observe.isGenerating());
  // Relay se carga antes que Vigilia en el manifest. No memorizar aquí su
  // presencia: hacerlo convertiría el valor en `false` durante toda la vida
  // de la página. El parser de Aurora Tools es la autoridad; el detector del
  // relay sólo queda como respaldo durante una carrera de arranque.
  const toolPendiente = texto => {
    if (!globalThis.__vigiliaCiclo && !globalThis.__vigiliaValidar && !globalThis.__vigilia) return false;
    let solicitudValida = false;
    try {
      solicitudValida = globalThis.__vigiliaValidar?.validar?.(texto)?.ok === true;
    } catch (_) {}
    return solicitudValida
      || Boolean(globalThis.__auroraRelayV2?.utils?.esBloqueToolPendiente?.(texto))
      || Boolean(globalThis.__vigilia?.multipartePendiente?.());
  };

  async function esperarTarget(base, deadline, cancelToken) {
    const inicioEspera = Date.now();
    while (Date.now() < deadline) {
      if (cancelToken?.cancelled) return null;
      if (providerAdapter.capabilities.images && !getStop() && Date.now() - inicioEspera > 3000) {
        const nuevas = imgsGeneradas().filter(s => !base.imgBase?.has(s));
        if (nuevas.length) return { imageOnly: true, imgSrcs: nuevas };
      }
      const cs = contenedores();
      if (policies.anchorAfterUser) {
        const ids = observe.getNewUserTurnIds?.(base.userIds) || [];
        for (const id of ids) marcarTurnoDeAIChat(id);
        const posterior = observe.findAssistantAfterUserIds?.(ids, cs);
        if (posterior) return posterior;
      }
      const porId = cs.filter(c => idContainer(c) && !base.ids.has(idContainer(c)));
      if (porId.length) {
        return porId.at(-1);
      }
      if (cs.length > base.count) return cs.at(-1);
      const lastPorRef = cs.at(-1);
      if (lastPorRef && !base.prev.has(lastPorRef)) return lastPorRef;
      const cambiado = cs.filter(c => base.texts?.has(c)
        && norm(textOf(c)) && norm(textOf(c)) !== base.texts.get(c));
      if (cambiado.length) return cambiado.at(-1);
      const last = cs.at(-1);
      if (last && norm(textOf(last)) && norm(textOf(last)) !== base.lastText) return last;
      await new Promise(resolve => {
        let done = false;
        const finish = () => { if (done) return; done = true; obs.disconnect(); clearTimeout(fallback); resolve(); };
        const obs = new MutationObserver(finish);
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
        const fallback = setTimeout(finish, 1000);
      });
    }
    return null;
  }

  const INICIO_DELAY = 300;

  function seguirTarget(target, { base, onChunk, cancelToken, timeoutMs, submitAt }) {
    return new Promise(resolve => {
      let current = target;
      const start = Date.now();
      let lastText = '', lastMd = '', lastChange = Date.now();
      let settle = null, hecho = false, capturando = false;
      let respondeMs = null, ultimaCaptura = submitAt;
      let onLifecycleState = null, vioGenerando = false;
      let stopPresente = Boolean(getStop());
      let lecturaDom = null;
      let completionDispose = null, completionTimer = null, completionFirma = '';
      let ultimoMd = 0;
      const perfAudit = {
        leerCalls: 0, targetScans: 0, siteObsCallbacks: 0, stopTransitions: 0,
        markdownCalls: 0, markdownMs: 0, markdownMaxMs: 0,
      };
      const markdownMedido = root => {
        const inicio = performance.now();
        const md = domToMarkdown(root);
        const costo = performance.now() - inicio;
        perfAudit.markdownCalls++;
        perfAudit.markdownMs += costo;
        perfAudit.markdownMaxMs = Math.max(perfAudit.markdownMaxMs, costo);
        return md;
      };
      const MD_MS = 350;
      const stopAuthoritative = Boolean(policies.authoritativeStop);
      const requireCompletionMarker = Boolean(
        policies.requireCompletionMarker && typeof observe.isComplete === 'function'
      );
      const configuredCompletionMarkerTimeoutMs = Number(policies.completionMarkerTimeoutMs);
      const COMPLETION_MARKER_TIMEOUT_MS = Number.isFinite(configuredCompletionMarkerTimeoutMs)
        ? Math.max(3000, Math.min(30000, configuredCompletionMarkerTimeoutMs))
        : 15000;
      let completionMarkerWaitStart = 0;
      let completionMarkerForced = false;
      const resetCompletionMarkerWait = () => {
        completionMarkerWaitStart = 0;
        completionMarkerForced = false;
      };
      const deferForCompletionMarker = reason => {
        if (!requireCompletionMarker || completionMarkerForced) return false;
        if (estaCompleto(current)) {
          if (completionMarkerWaitStart) {
            trace('completion_marker_ready', { reason, waitedMs: Date.now() - completionMarkerWaitStart });
          }
          completionMarkerWaitStart = 0;
          return false;
        }
        if (!completionMarkerWaitStart) {
          completionMarkerWaitStart = Math.max(lastChange || 0, Date.now());
          trace('completion_marker_wait', { reason, timeoutMs: COMPLETION_MARKER_TIMEOUT_MS });
          return true;
        }
        // Si el texto sigue creciendo mientras el sitio perdió temporalmente STOP,
        // el timeout cuenta desde la última mutación y nunca corta una respuesta viva.
        if (lastChange > completionMarkerWaitStart) completionMarkerWaitStart = lastChange;
        if (Date.now() - completionMarkerWaitStart < COMPLETION_MARKER_TIMEOUT_MS) return true;
        completionMarkerForced = true;
        trace('completion_marker_timeout', { reason, timeoutMs: COMPLETION_MARKER_TIMEOUT_MS });
        return false;
      };
      const proveedorOculto = () => document.hidden
        && document.documentElement?.dataset?.auroraCloudAskActive !== '1'
        && document.documentElement?.dataset?.auroraCloudRunActive !== '1';

      const leer = () => {
        if (!capturando) return;
        perfAudit.leerCalls++;
        let contenidoCapturado = String(textOf(current) || '').trim();
        let t = norm(contenidoCapturado);
        const placeholder = /^(thinking|reasoning|pensando|razonando)\.?$/i.test(t);
        perfAudit.targetScans++;
        const containers = contenedores();
        const latest = containers.at(-1);
        const latestId = idContainer(latest);
        const currentId = idContainer(current);
        const hayTurnoMasNuevo = latest && latest !== current && latestId &&
          !base?.ids?.has(latestId) && latestId !== currentId;
        const hayTurnoMasNuevoSinId = latest && latest !== current && !latestId &&
          containers.length > (base?.count || 0);
        if (!current?.isConnected || placeholder || hayTurnoMasNuevo || hayTurnoMasNuevoSinId) {
          const latestText = latest ? norm(textOf(latest)) : '';
          if (latest && latest !== current && latestText && !/^(thinking|reasoning|pensando|razonando)\.?$/i.test(latestText)) {
            current = latest;
            try { obs.observe(current, { childList: true, subtree: true, characterData: true }); } catch (_) {}
            contenidoCapturado = String(textOf(current) || '').trim();
            t = norm(contenidoCapturado);
          }
        }
        const sinRespuesta = !t || /^(thinking|reasoning|pensando|razonando|analyzing image|analizando)\.?$/i.test(t);
        if (stopAuthoritative && sinRespuesta) return;
        if (t === lastText) return;
        if (base?.lastText && t === base.lastText) return;
        lastText = t; lastChange = Date.now(); ultimaCaptura = Date.now();
        if (respondeMs === null && t) respondeMs = Date.now() - submitAt;
        const ahora = Date.now();
        if (ahora - ultimoMd >= MD_MS) {
          ultimoMd = ahora;
          const md = contenidoCapturado || markdownMedido(nodoTexto(current));
          onChunk?.(md || t, { turnId: idContainer(current) || null });
        }
      };

      const terminar = (reason) => {
        if (hecho) return; hecho = true;
        obs.disconnect(); lecturaDom?.cancel(); clearInterval(poll); clearTimeout(settle); clearTimeout(arranque);
        clearTimeout(completionTimer);
        try { completionDispose?.(); } catch (_) {}
        if (onLifecycleState) window.removeEventListener('message', onLifecycleState);
        document.removeEventListener('visibilitychange', onVisibility);
        capturando = true; leer();
        const esPlaceholder = /^(thinking|reasoning|pensando|razonando|json|code)\.?$/i.test(lastText);
        lastMd = String(textOf(current) || '').trim() || markdownMedido(nodoTexto(current));
        const imgSrcs = [...new Set([
          ...[...current.querySelectorAll('img')]
            .filter(i => (i.naturalWidth || i.width || 0) > 200 && !/avatar|icon|emoji/i.test(i.className || ''))
            .map(i => i.src),
          ...imgsGeneradas().filter(s => !base?.imgBase?.has(s)),
        ])].filter(s => s && !s.startsWith('data:'));
        trace('perf_summary', {
          reason,
          elapsedMs: Date.now() - start,
          leerCalls: perfAudit.leerCalls,
          targetScans: perfAudit.targetScans,
          siteObsCallbacks: perfAudit.siteObsCallbacks,
          stopTransitions: perfAudit.stopTransitions,
          markdownCalls: perfAudit.markdownCalls,
          markdownMs: Math.round(perfAudit.markdownMs * 10) / 10,
          markdownMaxMs: Math.round(perfAudit.markdownMaxMs * 10) / 10,
        });
        if (reason !== 'cancelled' && reason !== 'timeout') marcarTurnoDeAIChat(idContainer(current));
        resolve({
          ok: reason !== 'cancelled' && reason !== 'timeout' && ((!!lastText && !esPlaceholder) || imgSrcs.length > 0),
          text: esPlaceholder && !imgSrcs.length
            ? `Error: ${lastText} no produjo una respuesta antes del timeout.`
            : (lastMd || lastText || (imgSrcs.length ? '' : '(sin respuesta detectada)')),
          reason,
          respondeMs: respondeMs ?? (Date.now() - submitAt),
          generaMs: ultimaCaptura - submitAt,
          imgSrcs,
        });
      };

      const arranque = setTimeout(() => { capturando = true; leer(); }, INICIO_DELAY);

      const programarCierreProveedor = (detail = {}) => {
        if (hecho || cancelToken?.cancelled) return;
        capturando = true;
        leer();
        const texto = norm(textOf(current));
        const md = markdownMedido(nodoTexto(current));
        if (!texto || /^(thinking|reasoning|pensando|razonando|json|code)\.?$/i.test(texto)) return;
        // Una respuesta que solicita una Aurora Tool es un estado intermedio:
        // Vigilia todavía debe ejecutar y entregar el resultado. El final real
        // llegará en un turno posterior de esta misma solicitud Cloud.
        if (toolPendiente(textOf(current))) {
          trace('provider_completion_deferred', { reason: 'aurora_tool_pending', turnId: idContainer(current) || null });
          return;
        }
        const firma = `${texto}\u0000${md}`;
        if (completionTimer && firma === completionFirma) return;
        clearTimeout(completionTimer);
        completionFirma = firma;
        const waitMs = Math.max(350, Math.min(2500, Number(policies.completionSettleMs) || 700));
        trace('provider_completion_settle', { kind: detail?.kind || 'provider', waitMs, textLen: texto.length, mdLen: md.length });
        completionTimer = setTimeout(() => {
          completionTimer = null;
          if (hecho || cancelToken?.cancelled) return;
          leer();
          const textoFinal = norm(textOf(current));
          const mdFinal = markdownMedido(nodoTexto(current));
          const firmaFinal = `${textoFinal}\u0000${mdFinal}`;
          if (!textoFinal) return;
          if (toolPendiente(textOf(current))) {
            completionFirma = '';
            trace('provider_completion_deferred', { reason: 'aurora_tool_pending_settle', turnId: idContainer(current) || null });
            return;
          }
          if (firmaFinal !== completionFirma) {
            completionFirma = '';
            programarCierreProveedor(detail);
            return;
          }
          terminar('provider_complete');
        }, waitMs);
      };

      if (typeof observe.watchGenerationCompletion === 'function') {
        // The provider must inspect the turn owned by this relay request. Passing
        // a getter also follows legitimate target changes (retry/replacement)
        // without accepting completion controls from an older conversation turn.
        try { completionDispose = observe.watchGenerationCompletion(programarCierreProveedor, () => current); }
        catch (_) { completionDispose = null; }
      }

      const FIN_IDLE = Number(policies.finIdleMs) || 8000;
      const chequearFin = () => {
        if (!capturando || !lastText) return;
        if (proveedorOculto()) return;
        if (/^(thinking|reasoning|pensando|razonando)\.?$/i.test(lastText)) return;
        const minimo = 12000;
        if (Date.now() - submitAt < minimo) return;
        if (stopAuthoritative && getStop()) return;
        // Una vez observado STOP, su transición a SEND es la autoridad. El fallback
        // por idle queda sólo para el modo degradado donde STOP nunca fue visible.
        if (stopAuthoritative && vioGenerando) return;
        if (Date.now() - lastChange > FIN_IDLE) {
          if (deferForCompletionMarker('estable')) return;
          if (toolPendiente(lastText)) {
            console.log('[VTRACE]', 'relay_tool_pendiente_defer', { where: 'chequearFin', top: window.top === window, href: location.href, ts: Date.now() });
            trace('fin_deferred', { reason: 'tool_pending' });
            return;
          }
          return terminar('estable');
        }
      };

      const configuredStopSettleMs = Number(policies.stopSettleMs);
      const STOP_SETTLE_MS = Number.isFinite(configuredStopSettleMs)
        ? Math.max(250, Math.min(5000, configuredStopSettleMs))
        : 650;
      let settleFirma = '';
      const cancelarSettleStop = () => {
        clearTimeout(settle);
        settle = null;
        settleFirma = '';
      };
      const programarCierreStop = (reason = 'site_complete') => {
        if (hecho || !stopAuthoritative) return;
        if (getStop()) { cancelarSettleStop(); resetCompletionMarkerWait(); return; }
        if (observe.isToolWorking?.()) {
          cancelarSettleStop();
          trace('stop_settle_deferred', { reason, cause: 'tool_working' });
          return;
        }
        if (proveedorOculto()) return;

        if (!vioGenerando) {
          trace('stop_settle_deferred', { reason, cause: 'stop_not_seen' });
          return;
        }

        capturando = true;
        leer();
        const texto = norm(textOf(current));
        if (!texto || /^(thinking|reasoning|pensando|razonando|json|code)\.?$/i.test(texto)) return;
        if (deferForCompletionMarker(reason)) { cancelarSettleStop(); return; }
        const md = markdownMedido(nodoTexto(current));
        const firma = `${texto}\u0000${md}`;
        if (settle && firma === settleFirma) return;

        clearTimeout(settle);
        settleFirma = firma;
        trace('stop_settle_start', {
          reason, waitMs: STOP_SETTLE_MS, textLen: texto.length, mdLen: md.length,
        });
        settle = setTimeout(() => {
          settle = null;
          if (hecho || getStop() || observe.isToolWorking?.() || proveedorOculto()) {
            settleFirma = '';
            return;
          }
          if (deferForCompletionMarker(reason)) { settleFirma = ''; return; }

          leer();
          const textoFinal = norm(textOf(current));
          const mdFinal = markdownMedido(nodoTexto(current));
          const firmaFinal = `${textoFinal}\u0000${mdFinal}`;
          if (!textoFinal || /^(thinking|reasoning|pensando|razonando|json|code)\.?$/i.test(textoFinal)) return;
          if (firmaFinal !== settleFirma) {
            trace('stop_settle_changed', {
              reason, textLen: textoFinal.length, mdLen: mdFinal.length,
            });
            settleFirma = '';
            programarCierreStop(reason);
            return;
          }
          if (toolPendiente(textoFinal)) {
            console.log('[VTRACE]', 'relay_tool_pendiente_defer', { where: 'stop_settle', top: window.top === window, href: location.href, ts: Date.now() });
            trace('stop_settle_deferred', { reason, cause: 'tool_pending' });
            settleFirma = '';
            return;
          }
          trace('stop_settle_done', {
            reason, textLen: textoFinal.length, mdLen: mdFinal.length,
          });
          terminar(reason);
        }, STOP_SETTLE_MS);
      };

      lecturaDom = crearCoalescedorSinRaf(() => { leer(); chequearFin(); }, policies.domReadThrottleMs ?? 100);
      const obs = new MutationObserver(() => lecturaDom.schedule());
      obs.observe(target, { childList: true, subtree: true, characterData: true });
      const onVisibility = () => {
        if (!document.hidden) {
          leer();
          chequearFin();
          if (stopAuthoritative && !getStop() && lastText) programarCierreStop();
        }
      };
      document.addEventListener('visibilitychange', onVisibility);

      if (stopAuthoritative) {
        vioGenerando = stopPresente;
        trace('stop_wrapper_bound', {
          lifecycleBuild: globalThis.__auroraProviderLifecycle?.build || null,
          controlRoot: globalThis.__auroraProviderLifecycleState?.()?.controlRoot || null,
        });
        onLifecycleState = event => {
          const state = event.data;
          if (event.source !== window || state?.type !== 'AURORA_PROVIDER_GENERATION'
              || state.source !== 'aurora-provider-lifecycle' || state.adapter !== providerAdapter.id) return;
          if (state.phase !== 'start' && state.phase !== 'resume' && state.phase !== 'stop') return;
          perfAudit.siteObsCallbacks++;
          const stopAhora = state.phase !== 'stop';
          if (stopAhora === stopPresente && state.phase !== 'resume') return;
          stopPresente = stopAhora;
          perfAudit.stopTransitions++;

          if (stopAhora) {
            vioGenerando = true;
            cancelarSettleStop();
            resetCompletionMarkerWait();
            trace('stop_state', { present: true });
            return;
          }

          trace('stop_state', { present: false, vioGenerando, source: 'wrapper' });
          if (proveedorOculto()) { trace('stop_state_skip', { reason: 'oculto' }); return; }
          leer();
          const textoOk = lastText && !/^(thinking|reasoning|pensando|razonando)\.?$/i.test(lastText);
          trace('stop_state_check', { vioGenerando, textoOk, lastTextLen: lastText?.length || 0 });
          if (vioGenerando && textoOk) programarCierreStop('stop_to_send');
        };
        window.addEventListener('message', onLifecycleState);
        globalThis.__auroraProviderLifecycle?.rearm?.('capture_follow');
      }

      queueMicrotask(() => {
        if (hecho) return;
        capturando = true;
        leer();
        if (stopAuthoritative && !getStop() && lastText) programarCierreStop();
      });

      const STALL_MS = 15000;
      let stallAvisado = false;
      const poll = setInterval(() => {
        if (cancelToken?.cancelled) return terminar('cancelled');
        leer();
        chequearFin();
        if (stopAuthoritative) {
          const stopAhora = Boolean(getStop());
          if (stopAhora !== stopPresente) {
            stopPresente = stopAhora;
            if (stopAhora) {
              vioGenerando = true;
              cancelarSettleStop();
              resetCompletionMarkerWait();
            } else if (vioGenerando && lastText) programarCierreStop('stop_poll_fallback');
          } else if (!stopAhora && vioGenerando && lastText && !settle) {
            programarCierreStop('stop_poll_stable');
          }
        }
        if (!stallAvisado && observe.isToolWorking?.() && Date.now() - lastChange > STALL_MS) {
          stallAvisado = true;
          post({ type: 'AURORA_CLOUD_TOOL_STALLED', aiId: providerAdapter.id, stalledMs: Date.now() - lastChange });
        }
        if (Date.now() - start > timeoutMs) return terminar('timeout');
      }, 350);
    });
  }

  async function esperarRespuesta({ base, onChunk, cancelToken, timeoutMs = 600000, submitAt }) {
    const deadline = Date.now() + timeoutMs;
    const target = await esperarTarget(base, deadline, cancelToken);
    if (target?.imageOnly) {
      return { ok: true, text: '', reason: 'image_only', imgSrcs: target.imgSrcs,
               respondeMs: Date.now() - (submitAt || Date.now()), generaMs: Date.now() - (submitAt || Date.now()) };
    }
    if (!target) return { ok: false, text: '', reason: cancelToken?.cancelled ? 'cancelled' : 'never_started', respondeMs: null, generaMs: null };
    return seguirTarget(target, { base, onChunk, cancelToken, timeoutMs: deadline - Date.now(), submitAt: submitAt || Date.now() });
  }

  function providerReadyForDelivery() {
    if (typeof observe.isReadyForDelivery === 'function') {
      try { return Boolean(observe.isReadyForDelivery()); } catch (_) { return false; }
    }
    const input = getInput();
    if (!input || input.isConnected === false) return false;
    if (Boolean(observe.isGenerating?.()) || Boolean(getStop())) return false;
    if (input.disabled === true || input.readOnly === true) return false;
    if (String(input.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true') return false;
    return true;
  }

  const transportLatch = crearLatchAsincronoPorId(512);
  async function entregarTextoUnaVez(delivery) {
    const deliveryAt = performance.now();
    const packet = delivery && typeof delivery === 'object'
      ? delivery
      : { text: String(delivery || ''), images: [], files: [] };
    const payload = String(packet.text || '').trim();
    const images = Array.isArray(packet.images) ? packet.images : [];
    const files = Array.isArray(packet.files) ? packet.files : [];
    if (!payload && !images.length && !files.length) return { ok: false, error: 'feedback vacío', retryableBeforeSubmit: true };
    globalThis.__auroraProviderLifecycle?.rearm?.('tool_delivery');
    if (!providerReadyForDelivery()) {
      trace('delivery_deferred', { requestId: packet.requestId || null, reason: 'provider_ui_suspended' });
      return {
        ok: false, providerBusy: true, retryableBeforeSubmit: true,
        error: 'provider_ui_suspended',
      };
    }
    const input = getInput();
    if (!input) return { ok: false, error: 'composer no encontrado', retryableBeforeSubmit: true };
    trace('delivery_received', { requestId: packet.requestId || null, promptLen: payload.length });
    const userCountBefore = userTurns();
    if (images.length || files.length) {
      const attached = await act.attachFiles({ images, files });
      if (!attached) return { ok: false, error: 'el proveedor no confirmó los adjuntos', retryableBeforeSubmit: true };
    }
    const textAttachmentBaseline = textAttachmentCount(input);
    const insertAt = performance.now();
    if (payload) await injectText(input, payload);
    const insertDoneAt = performance.now();
    trace('delivery_inserted', {
      requestId: packet.requestId || null, promptLen: payload.length,
      preInsertMs: Math.round((insertAt - deliveryAt) * 10) / 10,
      insertMs: Math.round((insertDoneAt - insertAt) * 10) / 10,
    });
    const settleAt = performance.now();
    const settleMs = await settleInsertedText();
    const textGuard = payload
      ? await rejectConvertedTextAttachment(input, textAttachmentBaseline, packet.requestId)
      : { ok: true, clean: true };
    const guardDoneAt = performance.now();
    if (!textGuard.ok) {
      return {
        ok: false,
        error: 'el proveedor convirtió el feedback en un adjunto de texto; entrega cancelada',
        retryableBeforeSubmit: textGuard.clean,
      };
    }
    const submitAt = performance.now();
    const ok = await enviarVerificado(
      input, payload.length, { cancelled: false }, userCountBefore,
      { requireUserTurn: false, requestId: packet.requestId || null },
    );
    const submitDoneAt = performance.now();
    const timings = {
      preInsertMs: Math.round((insertAt - deliveryAt) * 10) / 10,
      insertMs: Math.round((insertDoneAt - insertAt) * 10) / 10,
      settleRequestedMs: settleMs,
      settleGuardMs: Math.round((guardDoneAt - settleAt) * 10) / 10,
      submitConfirmMs: Math.round((submitDoneAt - submitAt) * 10) / 10,
      totalMs: Math.round((submitDoneAt - deliveryAt) * 10) / 10,
    };
    trace('delivery_submitted', {
      requestId: packet.requestId || null, ok, ...timings,
    });
    return {
      ok,
      error: ok ? null : 'el proveedor no confirmó el envío dentro de la ventana segura',
      timings,
      submissionUnconfirmed: !ok,
    };
  }
  globalThis.__auroraProviderTransport = function entregarTextoVerificado(delivery) {
    const requestId = delivery && typeof delivery === 'object' ? delivery.requestId : null;
    return transportLatch.run(requestId, () => entregarTextoUnaVez(delivery));
  };
  globalThis.__auroraProviderTransportState = () => transportLatch.stats();
  document.documentElement.dataset.auroraProviderTransport = RELAY_BUILD;

  if (esTop) return;

  const post = m => {
    globalThis.__auroraCircuito?.tick();
    try { window.parent.postMessage({ ...m, relayContext }, '*'); } catch (_) {}
  };
  window.addEventListener('message', event => {
    if (event.source !== window || event.data?.type !== 'AURORA_VIGILIA_PROGRESS_EVENT') return;
    const payload = event.data.payload;
    if (payload?.type !== 'AURORA_AGENTIC_PROGRESS') return;
    post({
      ...payload,
      origin: {
        ...(payload.origin || {}),
        surface: relayContext.surface,
        surfaceInstanceId: relayContext.surfaceInstanceId,
        paneId: relayContext.paneId,
        channelId: relayContext.channelId,
        mode: relayContext.mode,
      },
    });
  });

  let anuncios = 0;
  const anunciar = () => {
    post({ type: 'AURORA_CLOUD_READY', host: location.hostname, relayBuild: RELAY_BUILD });
    if (++anuncios < 20) setTimeout(anunciar, 250);
  };
  anunciar();

  

  let ocupado = false, cancelActual = null, reqActual = null;
  let ultimoTurnoTerminado = 0;
  let ultimoFueTool = false;
  const colaAsks = [];
  const ASK_PENDING_KEY = 'aurora_cloud_ask_pending_v1';

  function leerAskPendiente() {
    try { return JSON.parse(sessionStorage.getItem(ASK_PENDING_KEY) || 'null'); } catch { return null; }
  }
  function guardarAskPendiente(value) {
    try { sessionStorage.setItem(ASK_PENDING_KEY, JSON.stringify(value)); return true; } catch { return false; }
  }
  function borrarAskPendiente(requestId) {
    try {
      const current = leerAskPendiente();
      if (!requestId || current?.requestId === requestId) sessionStorage.removeItem(ASK_PENDING_KEY);
    } catch (_) {}
  }

  const AI_CHAT_TURN_IDS_KEY = 'aurora_aiChat_turn_ids_v1';
  const INTERNAL_DELIVERIES_KEY = 'aurora_internal_deliveries_v1';
  const firmaInterna = value => {
    const texto = String(value || '').replace(/\r\n?/g, '\n').trim();
    let hash = 5381;
    for (let i = 0; i < texto.length; i++) hash = ((hash << 5) + hash) ^ texto.charCodeAt(i);
    return `${(hash >>> 0).toString(36)}:${texto.length}`;
  };
  const leerEntregasInternas = () => {
    try {
      const ahora = Date.now();
      return (JSON.parse(sessionStorage.getItem(INTERNAL_DELIVERIES_KEY) || '[]') || [])
        .filter(item => item?.firma && ahora - Number(item.ts || 0) < 30 * 60 * 1000);
    } catch (_) { return []; }
  };
  const guardarEntregasInternas = entries => {
    try { sessionStorage.setItem(INTERNAL_DELIVERIES_KEY, JSON.stringify(entries.slice(-200))); } catch (_) {}
  };
  const registrarEntregaInterna = (texto, meta = {}) => {
    const entries = leerEntregasInternas();
    const firma = firmaInterna(texto);
    if (!entries.some(item => item.firma === firma)) {
      entries.push({ firma, ts: Date.now(), requestId: String(meta.id || meta.requestId || '').slice(0, 180) });
      guardarEntregasInternas(entries);
    }
    return firma;
  };
  const esEntregaInterna = texto => {
    const firma = firmaInterna(texto);
    return leerEntregasInternas().some(item => item.firma === firma);
  };
  globalThis.__auroraRelayInternalDelivery = Object.freeze({ register: registrarEntregaInterna });
  function leerTurnosDeAIChat() {
    try { return JSON.parse(sessionStorage.getItem(AI_CHAT_TURN_IDS_KEY) || '[]'); } catch (_) { return []; }
  }
  function marcarTurnoDeAIChat(turnId) {
    if (!turnId) return;
    const arr = leerTurnosDeAIChat();
    if (arr.includes(turnId)) return;
    arr.push(turnId);
    if (arr.length > 200) arr = arr.slice(-200);
    try { sessionStorage.setItem(AI_CHAT_TURN_IDS_KEY, JSON.stringify(arr)); } catch (_) {}
  }

  let syncTimer = null;
  let ultimaFirmaHilo = '';
  const sincronizarHilo = () => {
    syncTimer = null;
    if (ocupado || observe.isGenerating()) return;
    if (leerMarcaNuevoChat()) return;
    const esFeedbackDeTool = texto => /^Tool "[^"]*" result\b/i.test(texto);
    const esFrameAuroraTool = texto => /^(?:\[tool:[^\]]+\]|\[AURORA MULTIPART\b|\[Aurora multipart:|\[Aurora: continue the original task\.)/i.test(String(texto || '').trim());
    const propiosDeAIChat = new Set(leerTurnosDeAIChat());
    const esDeAIChat = nodo => {
      const id = observe.getTurnId?.(nodo);
      return Boolean(id && propiosDeAIChat.has(id));
    };
    const esBloqueDeCodigoIncompleto = texto => {
      const m = texto.trim().match(/^```(\w*)\n?([\s\S]*?)\n?```$/);
      if (!m) return false;
      const cuerpo = m[2].trim();
      return !cuerpo || cuerpo.toLowerCase() === m[1].toLowerCase();
    };
    const turnos = [
      ...(observe.getUserTurns?.() || []).map(nodo => ({
        rol: 'user', nodo,
        texto: String(observe.readUser?.(nodo) ?? nodo.innerText ?? nodo.textContent ?? '').trim(),
      })),
      ...(observe.getAssistantTurns?.() || []).map(nodo => ({ rol: 'assistant', nodo, texto: textOf(nodo) })),
    ].filter(t => t.texto && !(t.rol === 'user' && (esFeedbackDeTool(t.texto)
      || esFrameAuroraTool(t.texto) || esEntregaInterna(t.texto))) && !esDeAIChat(t.nodo)
      && !esBloqueDeCodigoIncompleto(t.texto))
      .sort((a, b) => (a.nodo.compareDocumentPosition(b.nodo) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1)
      .map(({ rol, texto, nodo }) => ({ rol, texto, turnId: String(observe.getTurnId?.(nodo) || '') }));
    if (!turnos.length) return;
    // DOM chrome, cursor/composer and provider decorations mutate constantly.
    // Only publish when the committed conversation itself changed.
    const firmaHilo = JSON.stringify(turnos.map(turno => [turno.rol, turno.texto]));
    if (firmaHilo === ultimaFirmaHilo) return;
    ultimaFirmaHilo = firmaHilo;
    post({ type: 'AURORA_CLOUD_SYNC_HILO', url: location.href, aiId: providerAdapter.id, turnos });
  };
  const esMutacionSoloComposer = mutacion => {
    const composer = observe.getInput?.();
    const target = mutacion?.target;
    return Boolean(composer && target && (target === composer || composer.contains?.(target)));
  };
  const hiloObserver = new MutationObserver(mutations => {
    // Human typing must not be treated as provider/assistant activity.
    if (Array.isArray(mutations) && mutations.length && mutations.every(esMutacionSoloComposer)) return;
    // Debounce repeated mutations without resetting the timer indefinitely.
    if (!syncTimer) syncTimer = setTimeout(() => {
      syncTimer = null;
      if (!document.hidden) sincronizarHilo();
    }, 2200);
  });
  hiloObserver.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  globalThis.__auroraCircuito?.registrar(() => {
    try { hiloObserver.disconnect(); } catch (_) {}
    try { clearTimeout(syncTimer); } catch (_) {}
  });
  setTimeout(sincronizarHilo, 2200);

  // No idle generation poll here. Vigilia is armed by a trusted submit and CDP
  // owns generation/tool state for that cycle. A permanent 1.2 s poll made an
  // idle provider look active and kept waking the page unnecessarily.

  async function reanudarAskPendiente() {
    const pending = leerAskPendiente();
    if (!pending?.requestId || ocupado) return false;
    const remaining = Number(pending.deadline || 0) - Date.now();
    if (remaining <= 0) {
      borrarAskPendiente(pending.requestId);
      post({ type: 'AURORA_CLOUD_ANSWER', requestId: pending.requestId, ok: false,
        text: 'Error: la captura no sobrevivió antes del timeout.', reason: 'resume_timeout' });
      return false;
    }
    const cancel = { cancelled: false };
    ocupado = true; cancelActual = cancel; reqActual = pending.requestId;
    const now = contenedores();
    const base = {
      prev: new Set(now.length <= pending.baseCount ? now : []),
      ids: new Set(pending.ids || []),
      userIds: new Set(pending.userIds || []),
      count: Number(pending.baseCount || 0),
      lastEl: null,
      lastText: pending.lastText || '',
    };
    trace('ask_resume', { requestId: pending.requestId, remainingMs: remaining, baseCount: base.count });
    try {
      let chunkPend = null, chunkTimer = null, ultimoPost = 0;
      const postChunk = () => {
        if (chunkPend != null) post({ type: 'AURORA_CLOUD_CHUNK', requestId: pending.requestId,
          text: chunkPend.text, turnId: chunkPend.turnId || null });
        chunkPend = null; chunkTimer = null; ultimoPost = Date.now();
      };
      const res = await esperarRespuesta({
        base, cancelToken: cancel, submitAt: pending.submitAt || Date.now(), timeoutMs: remaining,
        onChunk: (text, meta = {}) => {
          chunkPend = { text, turnId: meta.turnId || null };
          const delay = Date.now() - ultimoPost;
          if (delay >= 140) postChunk(); else if (!chunkTimer) chunkTimer = setTimeout(postChunk, 140 - delay);
        },
      });
      if (chunkTimer) clearTimeout(chunkTimer);
      borrarAskPendiente(pending.requestId);
      let imagenes;
      if (res.imgSrcs?.length) {
        imagenes = (await Promise.all(res.imgSrcs.slice(0, 4).map(urlADataURL))).filter(Boolean);
      }
      trace('answer_resumed', { requestId: pending.requestId, ok: res.ok, reason: res.reason, imgs: imagenes?.length || 0 });
      post({ type: 'AURORA_CLOUD_ANSWER', requestId: pending.requestId, ok: res.ok,
        text: res.reason === 'cancelled' ? 'Cancelado por el usuario.' : (res.text || '(sin respuesta detectada)'),
        reason: res.reason, respondeMs: res.respondeMs, generaMs: res.generaMs,
        images: imagenes?.length ? imagenes : undefined });
    } catch (error) {
      borrarAskPendiente(pending.requestId);
      post({ type: 'AURORA_CLOUD_ANSWER', requestId: pending.requestId, ok: false,
        text: 'Error reanudando cloud-relay: ' + (error?.message || String(error)), reason: 'resume_error' });
    } finally {
      if (reqActual === pending.requestId) { ocupado = false; cancelActual = null; reqActual = null; }
    }
    return true;
  }

  window.addEventListener('beforeunload', () => {
    if (leerAskPendiente()?.requestId) post({ type: 'AURORA_CLOUD_RESETTING', reason: 'provider_navigation' });
  });

  const NEW_CHAT_KEY = 'aurora_cloud_new_chat_pending';

  function leerMarcaNuevoChat() {
    try { return JSON.parse(sessionStorage.getItem(NEW_CHAT_KEY) || 'null'); } catch { return null; }
  }

  function borrarMarcaNuevoChat() {
    try { sessionStorage.removeItem(NEW_CHAT_KEY); } catch (_) {}
  }

  let confirmandoNuevoChat = false;
  async function confirmarNuevoChatPendiente() {
    if (confirmandoNuevoChat) return false;
    const marca = leerMarcaNuevoChat();
    if (!marca?.requestId) return false;
    confirmandoNuevoChat = true;
    try {
      return await _confirmarNuevoChatPendiente(marca);
    } finally {
      confirmandoNuevoChat = false;
    }
  }
  async function _confirmarNuevoChatPendiente(marca) {
    const deadline = Date.now() + 30000;
    let limpioDesde = 0;
    const ESTABLE_MS = 500;
    while (Date.now() < deadline) {
      const count = contenedores().length;
      const candidato = observe.isNewConversationReady?.(marca) && Date.now() - marca.startedAt > 500;
      if (candidato && !limpioDesde) limpioDesde = Date.now();
      if (!candidato) limpioDesde = 0;
      if (candidato && Date.now() - limpioDesde >= ESTABLE_MS) {
        borrarMarcaNuevoChat();
        trace('new_chat_ready', { requestId: marca.requestId, url: location.href, count });
        post({ type: 'AURORA_CLOUD_READY', host: location.hostname, relayBuild: RELAY_BUILD });
        post({ type: 'AURORA_CLOUD_NEW_CHAT_ANSWER', requestId: marca.requestId,
          ok: true, reason: 'new_chat_ready', url: location.href });
        return true;
      }
      await new Promise(resolve => setTimeout(resolve, 80));
    }
    borrarMarcaNuevoChat();
    trace('new_chat_error', { requestId: marca.requestId, reason: 'new_chat_not_ready' });
    post({ type: 'AURORA_CLOUD_NEW_CHAT_ANSWER', requestId: marca.requestId,
      ok: false, reason: 'new_chat_not_ready', error: 'El composer limpio no quedó listo en 30s.' });
    return false;
  }

  function iniciarNuevoChat(requestId) {
    if (!requestId) return;
    if (ocupado || (policies.authoritativeStop && observe.isGenerating())) {
      post({ type: 'AURORA_CLOUD_NEW_CHAT_ANSWER', requestId, ok: false,
        reason: 'provider_busy', error: 'El panel todavía está generando.' });
      return;
    }
    const marca = { requestId, beforeUrl: location.href, beforeCount: contenedores().length, startedAt: Date.now() };
    try { sessionStorage.setItem(NEW_CHAT_KEY, JSON.stringify(marca)); }
    catch (err) {
      post({ type: 'AURORA_CLOUD_NEW_CHAT_ANSWER', requestId, ok: false,
        reason: 'storage_error', error: err?.message || String(err) });
      return;
    }
    trace('new_chat_start', { requestId, beforeUrl: marca.beforeUrl, beforeCount: marca.beforeCount });
    post({ type: 'AURORA_CLOUD_RESETTING', reason: 'new_chat' });
    if (!providerAdapter.capabilities.newChat || !act.startNewConversation()) {
      borrarMarcaNuevoChat();
      post({ type: 'AURORA_CLOUD_NEW_CHAT_ANSWER', requestId, ok: false,
        reason: 'new_chat_unsupported', error: 'El Provider Adapter no ofrece nueva conversación.' });
      return;
    }
    setTimeout(() => { if (paginaViva) confirmarNuevoChatPendiente(); }, 250);
  }
  let paginaViva = true;
  window.addEventListener('pagehide', () => { paginaViva = false; });

  setTimeout(() => confirmarNuevoChatPendiente(), 0);
  setTimeout(() => reanudarAskPendiente(), 0);

  function detenerNube(reason = 'stop') {
    if (cancelActual) cancelActual.cancelled = true;
    borrarAskPendiente(reqActual);
    act.stopGeneration?.();
    while (colaAsks.length) {
      const pendiente = colaAsks.shift();
      post({ type: 'AURORA_CLOUD_ANSWER', requestId: pendiente.requestId, ok: false, text: 'Cancelado antes de iniciar.', reason: 'cancelled_queued' });
    }
    trace('stop', { requestId: reqActual, reason });
    post({ type: 'AURORA_CLOUD_RESETTING', reason });
  }

  async function urlADataURL(url) {
    try {
      const blob = await (await fetch(url)).blob();
      return await new Promise((ok, err) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = err; r.readAsDataURL(blob); });
    } catch (_) {}
    try {
      const img = [...document.querySelectorAll('img')].find(i => i.src === url);
      if (img?.complete && img.naturalWidth) {
        const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        return c.toDataURL('image/png');
      }
    } catch (_) {}
    return null;
  }
  window.addEventListener('message', async (e) => {
    if (e.data?.type === 'AURORA_CLOUD_PING') { anunciar(); return; }
    if (e.data?.type === 'AURORA_CLOUD_STEER') {
      const requestId = String(e.data.requestId || '');
      if (!requestId) return;
      const nonce = `relay-steer-${requestId}`;
      let settled = false;
      const finish = result => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('message', onAck);
        post({ type: 'AURORA_CLOUD_STEER_ANSWER', requestId,
          ok: result?.ok === true, chars: Number(result?.chars || 0),
          queuedChars: Number(result?.queuedChars || 0), error: result?.error || '' });
      };
      const onAck = event => {
        const data = event.data;
        if (event.source !== window || data?.type !== 'AURORA_VIGILIA_STEERING_ACK' || data.nonce !== nonce) return;
        finish(data);
      };
      window.addEventListener('message', onAck);
      const timer = setTimeout(() => finish({ ok: false, error: 'Vigilia no confirmó el steering.' }), 6500);
      window.postMessage({ type: 'AURORA_VIGILIA_STEERING', nonce,
        action: e.data.action === 'cancel_steering' ? 'cancel_steering' : 'attach_next_tool',
        text: String(e.data.text || '') }, '*');
      return;
    }
    if (e.data?.type === 'AURORA_CLOUD_WHERE_AM_I') {
      post({ type: 'AURORA_CLOUD_WHERE_AM_I_ANSWER', requestId: e.data.requestId,
        url: location.href, ...estadoConversacion() });
      return;
    }
    if (e.data?.type === 'AURORA_CLOUD_STOP') { detenerNube(); return; }
    if (e.data?.type === 'AURORA_CLOUD_ANSWER_NOW') {
      const ok = Boolean(act.answerNow?.());
      trace('answer_now', { ok });
      post({ type: 'AURORA_CLOUD_ANSWER_NOW_ANSWER', requestId: e.data.requestId, ok });
      return;
    }
    // Regenerar y editar los hace el proveedor con sus propios botones: Aurora
    // no reenvía el prompt, solo acciona la UI que ya existe. Un adapter que no
    // implemente la acción responde ok:false y la UI no toca el historial.
    if (e.data?.type === 'AURORA_CLOUD_REGENERATE') {
      let r = { ok: false, error: 'Este proveedor no expone regenerar.' };
      try { if (act.regenerateLast) r = (await act.regenerateLast()) || { ok: false }; }
      catch (err) { r = { ok: false, error: err?.message || String(err) }; }
      trace('regenerate', r);
      post({ type: 'AURORA_CLOUD_REGENERATE_ANSWER', requestId: e.data.requestId, ...r });
      return;
    }
    if (e.data?.type === 'AURORA_CLOUD_EDIT_TURN') {
      let r = { ok: false, error: 'Este proveedor no expone editar.' };
      try {
        if (act.editTurn) {
          r = (await act.editTurn({ original: e.data.original, texto: e.data.texto })) || { ok: false };
        }
      } catch (err) { r = { ok: false, error: err?.message || String(err) }; }
      trace('edit_turn', r);
      post({ type: 'AURORA_CLOUD_EDIT_TURN_ANSWER', requestId: e.data.requestId, ...r });
      return;
    }
    if (e.data?.type === 'AURORA_CLOUD_NEW_CHAT') {
      try { iniciarNuevoChat(e.data.requestId); }
      catch (err) {
        trace('new_chat_error', { requestId: e.data.requestId, reason: 'relay_exception', error: err?.message || String(err) });
        post({ type: 'AURORA_CLOUD_NEW_CHAT_ANSWER', requestId: e.data.requestId, ok: false,
          reason: 'relay_exception', error: err?.message || String(err) });
      }
      return;
    }
    if (e.data?.type !== 'AURORA_CLOUD_ASK') return;
    const { prompt, requestId, images, files, captureTimeoutMs,
      preserveAuroraFocus, focusLeaseId } = e.data;
    if (!prompt || !requestId) return;
    document.documentElement.dataset.auroraCloudAskActive = '1';
    trace('ask_received', { requestId, promptLen: prompt.length, images: images?.length || 0, files: files?.length || 0 });

    if (requestId === reqActual) {
      trace('ask_duplicate_active', { requestId });
      return;
    }

    if (ocupado) {
      if (colaAsks.some(item => String(item?.requestId || '') === String(requestId))) {
        trace('ask_duplicate_queued', { requestId, queue: colaAsks.length });
        return;
      }
      colaAsks.push({ ...e.data });
      trace('ask_queued', { requestId, queue: colaAsks.length });
      return;
    }
    const cancel = { cancelled: false };
    cancelActual = cancel; reqActual = requestId; ocupado = true;
    const restoreHostFocus = reason => {
      if (!preserveAuroraFocus) return false;
      post({
        type: 'AURORA_CLOUD_FOCUS_RESTORE', requestId, focusLeaseId,
        leaseId: focusLeaseId, reason, __llmPane: e.data.__llmPane || 'cloud',
      });
      return true;
    };
    const installFocusInputRescue = () => {
      if (!preserveAuroraFocus) return () => {};
      const relayInput = detail => post({
        type: 'AURORA_CLOUD_FOCUS_INPUT', requestId, focusLeaseId,
        leaseId: focusLeaseId, __llmPane: e.data.__llmPane || 'cloud', ...detail,
      });
      const onBeforeInput = event => {
        if (!event.isTrusted) return;
        const inputType = String(event.inputType || 'insertText');
        if (!/^(?:insert|delete)/.test(inputType)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        relayInput({ inputType, data: event.data ?? '' });
      };
      const onPaste = event => {
        if (!event.isTrusted) return;
        const data = event.clipboardData?.getData?.('text/plain') || '';
        if (!data) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        relayInput({ inputType: 'insertFromPaste', data });
      };
      const onKeyDown = event => {
        if (!event.isTrusted || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        relayInput({ inputType: 'selectionMove', key: event.key });
      };
      const onPointerDown = event => {
        if (!event.isTrusted) return;
        post({
          type: 'AURORA_CLOUD_FOCUS_RELEASE', requestId, focusLeaseId,
          leaseId: focusLeaseId, __llmPane: e.data.__llmPane || 'cloud', reason: 'provider-pointer',
        });
      };
      document.addEventListener('beforeinput', onBeforeInput, true);
      document.addEventListener('paste', onPaste, true);
      document.addEventListener('keydown', onKeyDown, true);
      document.addEventListener('pointerdown', onPointerDown, true);
      return () => {
        document.removeEventListener('beforeinput', onBeforeInput, true);
        document.removeEventListener('paste', onPaste, true);
        document.removeEventListener('keydown', onKeyDown, true);
        document.removeEventListener('pointerdown', onPointerDown, true);
      };
    };
    const releaseFocusInputRescue = installFocusInputRescue();

    try {
      const input = getInput();
      if (!input) { post({ type: 'AURORA_CLOUD_ANSWER', requestId, ok: false, text: 'Error: no se encontró el input del AI (¿página cargada?)' }); return; }
      const configuredToolCooldown = Number(policies.toolFeedbackCooldownMs);
      const margenTool = Number.isFinite(configuredToolCooldown)
        ? Math.max(0, Math.min(5000, configuredToolCooldown))
        : 300;
      const configuredComposerCooldown = Number(policies.composerCooldownMs);
      const margenNormal = Number.isFinite(configuredComposerCooldown)
        ? Math.max(0, Math.min(5000, configuredComposerCooldown))
        : 1200;
      const margenComposer = ultimoFueTool ? margenTool : margenNormal;
      const cooldown = margenComposer - (Date.now() - ultimoTurnoTerminado);
      if (cooldown > 0) {
        trace('composer_cooldown', { requestId, waitMs: cooldown, toolFeedback: ultimoFueTool });
        await new Promise(r => setTimeout(r, cooldown));
      }
      if (cancel.cancelled) { post({ type: 'AURORA_CLOUD_ANSWER', requestId, ok: false, text: '' }); return; }
      trace('composer_ready', { requestId });
      // window.focus() acá robaba el foco real de pantalla en cada entrega
      // automática (no sólo tool-feedback): preserveAuroraFocus sólo es true
      // en el instante exacto en que el usuario está tipeando, así que en
      // cualquier entrega de fondo esto se disparaba igual. input.focus()
      // (nodo, más abajo) ya alcanza para que el composer acepte el texto.
      if ((images && images.length) || (files && files.length)) {
        trace('attachments_start', { requestId });
        const attachmentAt = Date.now();
        try {
          const ok = await act.attachFiles({ images, files });
          if (!ok) {
            post({ type: 'AURORA_CLOUD_ANSWER', requestId, ok: false,
              text: 'Error: el sitio Cloud no aceptó los adjuntos. Abrí el panel expandido, verificá permisos y reintentá.' });
            return;
          }
          trace('attachments_ready', { requestId, attachmentMs: Date.now() - attachmentAt });
          restoreHostFocus('attachments-ready');
        } catch (err) {
          post({ type: 'AURORA_CLOUD_ANSWER', requestId, ok: false, text: 'Error adjuntando archivo: ' + err.message });
          return;
        }
      }
      const textAttachmentBaseline = textAttachmentCount(input);
      await injectText(input, prompt);
      await settleInsertedText();
      restoreHostFocus('text-inserted');
      const textGuard = await rejectConvertedTextAttachment(input, textAttachmentBaseline, requestId);
      if (!textGuard.ok) {
        post({ type: 'AURORA_CLOUD_ANSWER', requestId, ok: false,
          text: 'Error: el proveedor convirtió el mensaje en un adjunto de texto. Aurora canceló el envío para no confundirlo con un documento.' });
        return;
      }
      const base0 = contenedores();
      const userCountBefore = userTurns();
      const base = {
        prev: new Set(base0),
        ids: new Set(base0.map(idContainer).filter(Boolean)),
        userIds: new Set((observe.getUserTurns?.() || []).map(idContainer).filter(Boolean)),
        count: base0.length,
        lastEl: base0[base0.length - 1] || null,
        lastText: base0.length ? norm(textOf(base0[base0.length - 1])) : '',
        texts: new Map(base0.map(turn => [turn, norm(textOf(turn))])),
        imgBase: new Set(imgSrcsPresentes()),
      };
      const submitAt = Date.now();
      guardarAskPendiente({
        requestId, submitAt,
        deadline: submitAt + (Number.isFinite(captureTimeoutMs) ? Math.max(1000, Math.min(900000, captureTimeoutMs)) : 600000),
        baseCount: base.count, ids: [...base.ids], userIds: [...base.userIds], lastText: base.lastText,
      });
      const seEnvio = await enviarVerificado(input, prompt.length, cancel, userCountBefore, {
        requestId, restoreHostFocus, preserveAuroraFocus,
      });
      if (!seEnvio) {
        borrarAskPendiente(requestId);
        post({ type: 'AURORA_CLOUD_ANSWER', requestId, ok: false,
          text: cancel.cancelled ? 'Cancelado por el usuario.' : 'Error: no se pudo enviar el mensaje al AI (iframe sin foco o botón enviar bloqueado). Reintentá.',
          reason: cancel.cancelled ? 'cancelled' : 'submit_failed' });
        return;
      }
      trace('submitted', { requestId });
      const CHUNK_MS = 140;
      let ultimoPost = 0, chunkPend = null, chunkTimer = null;
      const postChunk = () => { if (chunkPend != null) post({ type: 'AURORA_CLOUD_CHUNK', requestId,
        text: chunkPend.text, turnId: chunkPend.turnId || null }); chunkPend = null; ultimoPost = Date.now(); chunkTimer = null; };
      const res = await esperarRespuesta({
        base, cancelToken: cancel, submitAt,
        timeoutMs: Number.isFinite(captureTimeoutMs) ? Math.max(1000, Math.min(900000, captureTimeoutMs)) : 600000,
        onChunk: (text, meta = {}) => { chunkPend = { text, turnId: meta.turnId || null }; const d = Date.now() - ultimoPost; if (d >= CHUNK_MS) postChunk(); else if (!chunkTimer) chunkTimer = setTimeout(postChunk, CHUNK_MS - d); },
      });
      if (res.reason === 'timeout') detenerNube('timeout');
      let imagenes;
      if (res.imgSrcs?.length) {
        imagenes = (await Promise.all(res.imgSrcs.slice(0, 4).map(urlADataURL))).filter(Boolean);
      }
      trace('answer', { requestId, ok: res.ok, reason: res.reason, respondeMs: res.respondeMs, generaMs: res.generaMs, imgs: imagenes?.length || 0 });
      if (chunkTimer) { clearTimeout(chunkTimer); chunkTimer = null; }
      const finalText = res.reason === 'cancelled' ? 'Cancelado por el usuario.' : (res.text || (imagenes?.length ? '' : '(sin respuesta detectada)'));
      let familyHash = 5381;
      for (let i = 0; i < finalText.length; i++) familyHash = ((familyHash << 5) + familyHash) ^ finalText.charCodeAt(i);
      document.documentElement.dataset.auroraJsonFamilyConsumed = (familyHash >>> 0).toString(36);
      document.documentElement.dataset.auroraCloudAskActive = '0';
      post({ type: 'AURORA_CLOUD_ANSWER', requestId, ok: res.ok,
             text: finalText,
             reason: res.reason, respondeMs: res.respondeMs, generaMs: res.generaMs,
             images: imagenes?.length ? imagenes : undefined });
      ultimoTurnoTerminado = Date.now();
      ultimoFueTool = /\{\s*"tool"\s*:/.test(res.text || '');
    } catch (err) {
      post({ type: 'AURORA_CLOUD_ANSWER', requestId, ok: false, text: 'Error en cloud-relay: ' + err.message });
    } finally {
      releaseFocusInputRescue();
      restoreHostFocus('ask-finally');
      document.documentElement.dataset.auroraCloudAskActive = '0';
      borrarAskPendiente(requestId);
      if (reqActual === requestId) {
        ocupado = false;
        cancelActual = null;
        reqActual = null;
        const siguiente = colaAsks.shift();
        if (siguiente) {
          trace('ask_dequeued', { requestId: siguiente.requestId, queue: colaAsks.length });
          setTimeout(() => window.postMessage(siguiente, '*'), 0);
        }
      }
    }
  });
}

globalThis.__auroraRelayV2.createRelay = function createRelay(driver) {
  let started = false;
  return Object.freeze({
    driverId: driver?.id || 'unsupported',
    getContext() { return globalThis.__auroraRelaySurfaceContext?.() || null; },
    start() {
      if (started) return false;
      started = true;
      startAuroraRelayCore(driver);
      return true;
    },
  });
};
