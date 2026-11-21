(() => {
  'use strict';

  const esTop = window.top === window;
  const padre = location.ancestorOrigins?.[0] || '';
  if (!esTop && !/^chrome-extension:|^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(padre)) return;

  const BUILD = '2026-09-03.01-provider-retry-runtime';
  if (globalThis.__auroraCircuitoDisparado) return;
  const previous = globalThis.__auroraProviderLifecycle;
  if (previous?.build === BUILD) {
    previous.rearm?.('same_build');
    return;
  }
  try { previous?.dispose?.('upgrade'); } catch (_) {}

  const adapter = globalThis.__auroraRelayV2?.findProvider?.(location);
  if (!adapter?.observe) return;
  const observe = adapter.observe;
  const policies = adapter.policies || {};
  const configuredStopSettleMs = Number(policies.stopSettleMs);
  const stopSettleMs = Number.isFinite(configuredStopSettleMs)
    ? Math.max(250, Math.min(5000, configuredStopSettleMs))
    : 650;
  const configuredCompletionMarkerTimeoutMs = Number(policies.completionMarkerTimeoutMs);
  const completionMarkerTimeoutMs = Number.isFinite(configuredCompletionMarkerTimeoutMs)
    ? Math.max(3000, Math.min(30000, configuredCompletionMarkerTimeoutMs))
    : 15000;
  const eventDriven = Boolean(policies.authoritativeStop);
  const activityDriven = !eventDriven && typeof observe.getStopControl === 'function';
  const rootElement = document.documentElement;
  const providerRetryPolicy = policies.providerErrorRetry;
  const providerRetryKinds = new Set(Array.isArray(providerRetryPolicy?.kinds)
    ? providerRetryPolicy.kinds.map(String) : []);
  const providerRetryDelays = (Array.isArray(providerRetryPolicy?.delaysMs)
    ? providerRetryPolicy.delaysMs : []).map(Number)
    .filter(delay => Number.isFinite(delay) && delay >= 250).slice(0, 8);
  const providerRetryMax = Math.max(0, Math.min(8,
    Number(providerRetryPolicy?.maxAttempts) || providerRetryDelays.length));
  const providerRetryTransitionMs = Math.max(1000, Math.min(30000,
    Number(providerRetryPolicy?.transitionTimeoutMs) || 6000));
  const providerRetryEnabled = providerRetryMax > 0 && providerRetryKinds.size > 0
    && providerRetryDelays.length > 0 && typeof observe.getProviderError === 'function'
    && typeof observe.retryLastTurn === 'function';

  let disposed = false;
  let lastGenerating = false;
  let lastCompletion = null;
  let active = null;
  let generationSeq = 0;
  const stats = {
    starts: 0, stops: 0, ends: 0, completions: 0, streamEvents: 0,
    stalls: 0,
    controlCallbacks: 0, streamCallbacks: 0,
    lightSnapshots: 0, fullSnapshots: 0, rearms: 0,
  };

  const textNode = turn => observe.getTextNode?.(turn) || turn || null;
  const plainText = turn => String(textNode(turn)?.innerText || textNode(turn)?.textContent || '').trim();
  const turnId = turn => String(observe.getTurnId?.(turn) || '');
  const currentContext = () => {
    try {
      return globalThis.__auroraRelaySurfaceContext?.() || {
        surface: esTop ? 'tab' : 'embedded-unknown',
        surfaceInstanceId: null, paneId: null, channelId: null,
        role: null, runId: null, mode: esTop ? 'top-level' : 'embedded',
        providerId: adapter.id,
      };
    } catch (_) {
      return { surface: esTop ? 'tab' : 'embedded-unknown', mode: esTop ? 'top-level' : 'embedded' };
    }
  };

  function snapshot({ includeText = true, assistant = null } = {}) {
    const turns = observe.getAssistantTurns?.() || [];
    const selected = assistant || turns.at(-1) || observe.getLatestAssistant?.() || null;
    let raw = '';
    let text = '';
    if (includeText && selected) {
      stats.fullSnapshots++;
      raw = String(observe.readAssistant?.(selected) || '').trim();
      const codeNodes = [...(selected.querySelectorAll?.('pre code, pre') || [])];
      const code = String(codeNodes.at(-1)?.innerText || codeNodes.at(-1)?.textContent || '').trim();
      text = code && /^\s*\{[\s\S]*"tool"\s*:/i.test(code) && !raw.includes(code)
        ? `${raw}\n\n\`\`\`json\n${code}\n\`\`\`` : raw;
    } else {
      stats.lightSnapshots++;
    }
    const composerReady = Boolean(observe.getInput?.());
    const uiGenerating = Boolean(observe.isGenerating?.());
    const completionConfirmed = Boolean(active?.completionSignaled || lastCompletion);
    const generating = uiGenerating && !completionConfirmed;
    return {
      adapter: adapter.id, version: adapter.version, provider: location.hostname,
      conversation: `${location.origin}${observe.getConversationKey?.() || location.pathname}`,
      capabilities: adapter.capabilities || {}, context: currentContext(),
      composerReady, generating,
      state: completionConfirmed && uiGenerating ? 'awaiting-composer'
        : generating ? 'generating' : composerReady ? 'idle' : 'booting',
      text, raw, turnId: turnId(selected), turnIndex: Math.max(0, turns.indexOf(selected)),
      uiGenerating, completionConfirmed,
      generationEvents: eventDriven, generationActivityEvents: activityDriven,
      lifecycleBuild: BUILD,
    };
  }

  function emit(phase, detail = {}) {
    globalThis.__auroraCircuito?.tick();
    const message = {
      type: 'AURORA_PROVIDER_GENERATION', source: 'aurora-provider-lifecycle',
      build: BUILD, adapter: adapter.id, phase, ts: Date.now(), ...detail,
    };
    if (rootElement) {
      rootElement.dataset.auroraProviderLifecycle = phase;
      rootElement.dataset.auroraProviderLifecycleBuild = BUILD;
      rootElement.dataset.auroraProviderLifecycleGeneration = String(detail.generationId || '');
    }
        try { window.postMessage(message, '*'); } catch (_) {}

  }

  let providerRetryObserver = null;
  let providerRetryTimer = null;
  let providerRetryProbeTimer = null;
  let providerRetryCheckQueued = false;
  let providerRetryAttempts = 0;
  let providerRetrySignature = '';
  let providerRetryState = 'idle';
  let providerRetryDeadline = 0;
  let providerRetryExhaustedSent = false;
  const providerRetryStats = { retries: 0, exhausted: 0 };

  const retryableProviderError = () => {
    let error = null;
    try { error = observe.getProviderError?.() || null; } catch (_) { return null; }
    return error?.retryable === true && providerRetryKinds.has(String(error.kind)) ? error : null;
  };
  const providerErrorSignature = error => String(error?.id
    || `${error?.kind || ''}\u0000${error?.message || ''}`);
  const clearProviderRetryTimer = () => {
    clearTimeout(providerRetryTimer);
    providerRetryTimer = null;
  };
  const resetProviderRetry = () => {
    clearProviderRetryTimer();
    clearTimeout(providerRetryProbeTimer);
    providerRetryProbeTimer = null;
    providerRetryAttempts = 0;
    providerRetrySignature = '';
    providerRetryState = 'idle';
    providerRetryDeadline = 0;
    providerRetryExhaustedSent = false;
  };

  function checkProviderRetry(reason = 'provider_error_mutation') {
    if (!providerRetryEnabled || disposed) return;
    if (observe.isGenerating?.()) {
      clearProviderRetryTimer();
      if (providerRetrySignature) providerRetryState = 'generating';
      return;
    }
    const error = retryableProviderError();
    if (!error) {
      if (providerRetryState === 'awaiting-generation' && Date.now() < providerRetryDeadline) return;
      resetProviderRetry();
      return;
    }
    const signature = providerErrorSignature(error);
    if (!providerRetrySignature) providerRetrySignature = signature;
    else if (providerRetryState === 'idle') {
      providerRetrySignature = signature;
      providerRetryAttempts = 0;
      providerRetryExhaustedSent = false;
    } else providerRetrySignature = signature;

    if (providerRetryState === 'awaiting-generation' && Date.now() < providerRetryDeadline) return;
    if (providerRetryAttempts >= providerRetryMax) {
      clearProviderRetryTimer();
      providerRetryState = 'exhausted';
      if (!providerRetryExhaustedSent) {
        providerRetryExhaustedSent = true;
        providerRetryStats.exhausted++;
        emit('provider-retry-exhausted', {
          reason, errorKind: error.kind, attempts: providerRetryAttempts,
        });
      }
      return;
    }
    if (providerRetryTimer) return;
    const policyDelay = providerRetryDelays[Math.min(providerRetryAttempts, providerRetryDelays.length - 1)];
    const reportedDelay = Number(error.retryAfterMs);
    const delayMs = providerRetryPolicy?.useErrorDelay && Number.isFinite(reportedDelay)
      ? Math.max(250, Math.min(24 * 60 * 60 * 1000,
        reportedDelay + Math.max(0, Number(providerRetryPolicy.errorDelayBufferMs) || 0)))
      : policyDelay;
    providerRetryState = 'scheduled';
    emit('provider-retry-scheduled', {
      reason, errorKind: error.kind, attempt: providerRetryAttempts + 1, delayMs,
    });
    providerRetryTimer = setTimeout(() => {
      providerRetryTimer = null;
      if (disposed || observe.isGenerating?.()) return;
      const current = retryableProviderError();
      if (!current || providerErrorSignature(current) !== providerRetrySignature) {
        checkProviderRetry('provider_error_changed_before_retry');
        return;
      }
      let clicked = false;
      try { clicked = observe.retryLastTurn(current) === true; } catch (_) { clicked = false; }
      if (!clicked) {
        providerRetryAttempts++;
        providerRetryState = 'retry-failed';
        checkProviderRetry('provider_retry_control_missing');
        return;
      }
      providerRetryAttempts++;
      providerRetryStats.retries++;
      providerRetryState = 'awaiting-generation';
      providerRetryDeadline = Date.now() + providerRetryTransitionMs;
      emit('provider-retry-clicked', {
        errorKind: current.kind, attempt: providerRetryAttempts,
      });
      if (providerRetryPolicy?.notifySubmit !== false) notifySubmit('provider-error-retry');
      clearTimeout(providerRetryProbeTimer);
      providerRetryProbeTimer = setTimeout(() => {
        providerRetryProbeTimer = null;
        checkProviderRetry('provider_retry_transition_timeout');
      }, providerRetryTransitionMs);
    }, delayMs);
  }

  function queueProviderRetryCheck(reason) {
    if (!providerRetryEnabled || providerRetryCheckQueued || disposed) return;
    providerRetryCheckQueued = true;
    queueMicrotask(() => {
      providerRetryCheckQueued = false;
      checkStopState('provider_error_mutation');
      checkProviderRetry(reason);
    });
  }

  function commonAncestor(a, b) {
    if (!a) return null;
    if (!b) return a.closest?.('form') || a.parentElement || null;
    let node = a;
    for (let hops = 0; hops < 10 && node; hops++, node = node.parentElement) {
      if (node.contains?.(b)) return node;
    }
    return null;
  }

  function generationControlRoot() {
    const input = observe.getInput?.() || null;
    const control = observe.getStopControl?.() || observe.getSendControl?.({ visible: false }) || null;
    return input?.closest?.('form') || commonAncestor(input, control) || input?.parentElement || null;
  }

  function conversationRoot() {
    const turns = observe.getAssistantTurns?.() || [];
    const first = turns[0] || null;
    const last = turns.at(-1) || null;
    const shared = commonAncestor(first, last);
    return observe.getConversationRoot?.() || shared?.parentElement || observe.getInput?.()?.closest?.('main') || document.body;
  }

  function pickTarget(run) {
    const turns = observe.getAssistantTurns?.() || [];
    if (!turns.length) return null;
    if (policies.anchorAfterUser && run.anchorUserIds.length) {
      const anchored = observe.findAssistantAfterUserIds?.(run.anchorUserIds, turns);
      if (anchored) return anchored;
    }
    const byId = turns.filter(turn => turnId(turn) && !run.baselineIds.has(turnId(turn)));
    if (byId.length) return byId.at(-1);
    if (turns.length > run.baselineCount) return turns.at(-1);
    const latest = turns.at(-1);
    if (latest && !run.baselineRefs.has(latest)) return latest;
    if (latest && plainText(latest) && plainText(latest) !== run.baselineText) return latest;
    return run.target?.isConnected ? run.target : null;
  }

  function streamSnapshot(run, target, text) {
    const value = snapshot({ includeText: false, assistant: target });
    value.generating = true;
    value.state = 'generating';
    value.text = text;
    value.raw = text;
    return value;
  }

  function readActive() {
    const run = active;
    if (!run || run.ownedByCloudAsk || run.completionSignaled || disposed) return;
    const candidate = pickTarget(run);
    if (candidate) run.target = candidate;
    if (!run.target) return;
    const text = plainText(run.target);
    if (!text || text === run.baselineText || text === run.lastText) return;
    run.lastText = text;
    run.lastChange = Date.now();
    clearTimeout(run.startTimer);
    run.startTimer = null;
    stats.streamEvents++;
    emit('stream', {
      generationId: run.id, snapshot: streamSnapshot(run, run.target, text),
      textLength: text.length,
    });
    if (run.completionPending && !run.completionSignaled) {
      const detail = run.completionPending;
      queueMicrotask(() => completeFromProviderSignal(run, detail));
    }
    if (run.startedFromSubmit && !run.sawStop && !observe.isGenerating?.()) {
      clearTimeout(run.stoplessTimer);
      run.stoplessTimer = setTimeout(() => {
        if (active !== run || run.sawStop || observe.isGenerating?.()) return;
        stopGeneration('submitted_stream_settled_without_stop');
      }, 1400);
    }
  }

  function scheduleRead() {
    const run = active;
    if (!run || run.ownedByCloudAsk || run.readScheduled) return;
    const wait = Math.max(0, 120 - (Date.now() - run.lastReadAt));
    if (!wait) {
      run.lastReadAt = Date.now();
      readActive();
      return;
    }
    run.readScheduled = setTimeout(() => {
      if (active !== run) return;
      run.readScheduled = null;
      run.lastReadAt = Date.now();
      readActive();
    }, wait);
  }

  function observeStreamRoot(run, root) {
    if (!run || !root || run.streamRoot === root) return;
    try { run.streamObserver?.disconnect(); } catch (_) {}
    if (!run.streamObserver) {
      run.streamObserver = new MutationObserver(() => {
        if (active !== run) return;
        stats.streamCallbacks++;
        scheduleRead();
        checkStopState('stream_mutation');
        if (active === run && run.completionDeferred && !observe.isGenerating?.()) {
          run.completionDeferred = false;
          clearTimeout(run.completionForceTimer);
          run.completionForceTimer = null;
          queueMicrotask(() => completeActive('completion_marker_mutation'));
        }
      });
    }
    run.streamRoot = root;
    run.streamObserver.observe(root, {
      childList: true, subtree: true, characterData: true, attributes: true,
    });
  }

  function stopActiveObservers(run) {
    try { run.streamObserver?.disconnect(); } catch (_) {}
    try { run.completionDispose?.(); } catch (_) {}
    clearTimeout(run.readScheduled);
    clearTimeout(run.settleTimer);
    clearTimeout(run.stoplessTimer);
    clearTimeout(run.startTimer);
    clearTimeout(run.completionForceTimer);
    run.readScheduled = null;
    run.settleTimer = null;
    run.stoplessTimer = null;
    run.startTimer = null;
    run.completionForceTimer = null;
    run.completionDeferred = false;
    run.completionDispose = null;
    run.streamRoot = null;
  }

  function completeFromProviderSignal(run, detail = {}) {
    if (!run || active !== run || disposed || run.completionSignaled) return;
    run.completionPending = detail;
    readActive();
    const target = pickTarget(run) || run.target;
    if (target) run.target = target;
    const finalSnapshot = snapshot({ includeText: true, assistant: run.target });
    if (!finalSnapshot.text) return;
    run.completionPending = null;
    run.completionSignaled = true;
    lastCompletion = {
      generationId: run.id, turnId: finalSnapshot.turnId,
      conversation: finalSnapshot.conversation, ts: Date.now(),
    };
    try { run.completionDispose?.(); } catch (_) {}
    run.completionDispose = null;
    finalSnapshot.generating = false;
    finalSnapshot.state = finalSnapshot.composerReady ? 'idle' : 'booting';
    finalSnapshot.completionConfirmed = true;
    finalSnapshot.completionSignal = String(detail.kind || policies.completionSignal || 'provider');
    stats.completions++;
    emit('complete', {
      generationId: run.id, owner: run.ownedByCloudAsk ? 'cloud-ask' : 'provider',
      reason: finalSnapshot.completionSignal, snapshot: finalSnapshot,
      durationMs: Date.now() - run.startedAt,
      providerDurationMs: Number(detail.durationMs || 0),
    });
    stopActiveObservers(run);
    active = null;
    lastGenerating = false;
  }

  function completeActive(reason = 'stop_disappeared') {
    const run = active;
    if (!run || disposed) return;
    if (run.ownedByCloudAsk) {
      stopActiveObservers(run);
      active = null;
      stats.ends++;
      emit('end', {
        generationId: run.id, owner: 'cloud-ask', reason,
        snapshot: snapshot({ includeText: false }), streamEvents: 0,
        durationMs: Date.now() - run.startedAt,
      });
      return;
    }
    if (observe.isToolWorking?.()) {
      run.settleSignature = '';
      clearTimeout(run.settleTimer);
      run.settleTimer = setTimeout(() => completeActive('tool_working_settled'), stopSettleMs);
      return;
    }
    readActive();
    const target = pickTarget(run) || run.target;
    if (target) run.target = target;

    const requiresMarker = Boolean(policies.requireCompletionMarker
      && typeof observe.isComplete === 'function');
    if (requiresMarker && !run.completionForced && (!run.target || !observe.isComplete(run.target))) {
      run.completionDeferred = true;
      run.settleSignature = '';
      clearTimeout(run.settleTimer);
      clearTimeout(run.completionForceTimer);
      run.completionForceTimer = setTimeout(() => {
        if (active !== run || observe.isGenerating?.()) return;
        run.completionDeferred = false;
        run.completionForced = true;
        completeActive('completion_marker_timeout');
      }, completionMarkerTimeoutMs);
      return;
    }
    run.completionDeferred = false;
    clearTimeout(run.completionForceTimer);
    run.completionForceTimer = null;
    const finalSnapshot = snapshot({ includeText: true, assistant: run.target });
    const signature = `${finalSnapshot.turnId}\u0000${finalSnapshot.text}\u0000${finalSnapshot.raw}`;
    if (run.settleSignature && signature !== run.settleSignature) {
      run.settleSignature = signature;
      clearTimeout(run.settleTimer);
      run.settleTimer = setTimeout(() => completeActive(reason), stopSettleMs);
      return;
    }
    if (!run.settleSignature) {
      run.settleSignature = signature;
      run.settleTimer = setTimeout(() => completeActive(reason), stopSettleMs);
      return;
    }
    if (observe.isGenerating?.()) {
      run.settleSignature = '';
      return;
    }
    stopActiveObservers(run);
    active = null;
    stats.ends++;
    emit('end', {
      generationId: run.id, owner: run.ownedByCloudAsk ? 'cloud-ask' : 'provider',
      reason, snapshot: finalSnapshot,
      streamEvents: run.streamEventsAtStart === stats.streamEvents
        ? 0 : stats.streamEvents - run.streamEventsAtStart,
      durationMs: Date.now() - run.startedAt,
    });
  }

  function beginGeneration(reason = 'submit', { fromSubmit = false } = {}) {
    if (active || disposed) return;
    lastCompletion = null;
    lastGenerating = Boolean(observe.isGenerating?.());
    const turns = observe.getAssistantTurns?.() || [];
    const users = observe.getUserTurns?.() || [];
    const userIds = users.map(turnId).filter(Boolean);
    const last = turns.at(-1) || null;
    const run = active = {
      id: `provider-generation-${Date.now()}-${++generationSeq}`,
      startedAt: Date.now(), reason,
      ownedByCloudAsk: rootElement?.dataset?.auroraCloudAskActive === '1',
      baselineIds: new Set(turns.map(turnId).filter(Boolean)),
      baselineRefs: new Set(turns), baselineCount: turns.length,
      baselineText: plainText(last), anchorUserIds: userIds.length ? [userIds.at(-1)] : [],
      target: null, lastText: '', lastChange: Date.now(),
      lastReadAt: Number.NEGATIVE_INFINITY, readScheduled: null,
      settleTimer: null, settleSignature: '', streamObserver: null,
      streamRoot: null,
      stoplessTimer: null, startedFromSubmit: Boolean(fromSubmit),
      startTimer: null,
      sawStop: Boolean(observe.isGenerating?.()),
      completionSignaled: false, completionPending: null, completionDispose: null,
      completionDeferred: false, completionForced: false, completionForceTimer: null,
      streamEventsAtStart: stats.streamEvents,
    };
    stats.starts++;
    emit('start', {
      generationId: run.id, owner: run.ownedByCloudAsk ? 'cloud-ask' : 'provider',
      reason, snapshot: snapshot({ includeText: false }),
    });
    // El pane cloud-ask ya maneja su propio ciclo síncrono (relay-core.js) --
    // pedirle a background que vigile ahí sería redundante. Pero en modo tab
    // real nadie más lo pide: el sensor de vigilia/ciclo.js está deshabilitado
    // a propósito (autoridad 'cdp_authoritative'), y notifySubmit() sólo hace
    // bookkeeping interno de ESTE módulo, nunca avisa a background. Sin este
    // aviso, un mensaje mandado por Aurora (CDP, no confiable) nunca activaba
    // el watcher ni el símbolo de "procesando" -- confirmado en vivo: el
    // mismo submit por CDP sí quedaba registrado acá (stats.starts subía) pero
    // _vigiliaCdpWatchers se quedaba en 0 para siempre.
    if (!run.ownedByCloudAsk) {
      try {
        const baselineTurnIds = [...run.baselineIds];
        window.postMessage({
          type: 'AURORA_VIGILIA_STEERING', action: 'ensure_watch',
          baselineTurnIds, baselineTurnId: baselineTurnIds.at(-1) || '',
        }, '*');
      } catch (_) {}
    }
    if (!run.ownedByCloudAsk && typeof observe.watchGenerationCompletion === 'function') {
      try {
        run.completionDispose = observe.watchGenerationCompletion(detail => {
          queueMicrotask(() => completeFromProviderSignal(run, detail));
        });
      } catch (_) { run.completionDispose = null; }
    }
    if (run.startedFromSubmit && !run.sawStop) {
      run.startTimer = setTimeout(() => {
        if (active !== run || run.sawStop || run.lastText || observe.isGenerating?.()) return;
        stopActiveObservers(run);
        active = null;
        stats.stalls++;
        emit('stalled', {
          generationId: run.id, owner: run.ownedByCloudAsk ? 'cloud-ask' : 'provider',
          reason: 'submit_accepted_without_generation', durationMs: Date.now() - run.startedAt,
        });
      }, 45000);
    }
    if (run.ownedByCloudAsk) return;
    observeStreamRoot(run, conversationRoot());
    scheduleRead();
  }

  function stopGeneration(reason = 'stop_disappeared') {
    const run = active;
    if (!run || disposed) return;
    stats.stops++;
    emit('stop', {
      generationId: run.id, owner: run.ownedByCloudAsk ? 'cloud-ask' : 'provider',
      reason, authoritative: eventDriven,
    });
    if (!eventDriven) {
      if (!run.completionSignaled && run.completionDispose) return;
      stopActiveObservers(run);
      active = null;
      return;
    }
    completeActive(reason);
  }

  function checkStopState(reason = 'control_mutation') {
    if ((!eventDriven && !activityDriven) || disposed) return;
    const now = Boolean(observe.isGenerating?.());
    if (now === lastGenerating) return;
    lastGenerating = now;
    if (now) {
      if (active) {
        active.sawStop = true;
        clearTimeout(active.startTimer);
        active.startTimer = null;
        clearTimeout(active.stoplessTimer);
        active.stoplessTimer = null;
        clearTimeout(active.settleTimer);
        clearTimeout(active.completionForceTimer);
        active.settleTimer = null;
        active.completionForceTimer = null;
        active.completionDeferred = false;
        active.completionForced = false;
        active.settleSignature = '';
        emit('resume', { generationId: active.id, reason });
      } else beginGeneration(reason);
    } else stopGeneration(reason);
  }

  function rearm(reason = 'manual') {
    if (disposed) return false;
    stats.rearms++;
    emit('ready', {
      eventDriven, activityDriven, reason, controlRoot: null,
      generationId: active?.id || null,
      owner: active?.ownedByCloudAsk ? 'cloud-ask' : active ? 'provider' : null,
      snapshot: snapshot({ includeText: false }),
    });
    return eventDriven || activityDriven;
  }

  function notifySubmit(reason = 'submit') {
    if (disposed || (!eventDriven && !activityDriven)) return false;
    rearm(`submit_rearm:${reason}`);
    if (!active) beginGeneration(`submit:${reason}`, { fromSubmit: true });
    else active.startedFromSubmit = true;
    return true;
  }

  const onMessage = event => {
    if (event.source !== window || event.data?.type !== 'AURORA_PROVIDER_LIFECYCLE_ARM') return;
    rearm(event.data.reason || 'arm_request');
  };
  let submitNotificationQueued = false;
  let submitNotificationReason = '';
  const notifySubmitAfterProvider = reason => {
    submitNotificationReason = submitNotificationReason || reason;
    if (submitNotificationQueued) return;
    submitNotificationQueued = true;
    setTimeout(() => {
      submitNotificationQueued = false;
      const queuedReason = submitNotificationReason || reason;
      submitNotificationReason = '';
      if (!disposed) notifySubmit(queuedReason);
    }, 0);
  };
  const onInteraction = event => {
    if (event.type === 'keydown' && (event.key !== 'Enter' || event.shiftKey)) return;
    const input = observe.getInput?.();
    const send = observe.getSendControl?.({ visible: false });
    const stop = observe.getStopControl?.();
    const target = event.target;
    if (event.type === 'click' && stop && (target === stop || stop.contains?.(target))) {
      const run = active;
      if (run) {
        stopActiveObservers(run);
        active = null;
        lastGenerating = false;
        emit('cancelled', {
          generationId: run.id,
          reason: event.isTrusted === true ? 'user_stop_click' : 'programmatic_stop_click',
        });
      }
      return;
    }
    if (event.isTrusted !== true) return;
    if (event.type === 'keydown' && target === input) notifySubmitAfterProvider('composer_enter');
    else if (event.type === 'click' && send && (target === send || send.contains?.(target))) {
      notifySubmitAfterProvider('send_click');
    }
  };
  const onFormSubmit = event => {
    const input = observe.getInput?.();
    if (input && (event.target === input.closest?.('form') || event.target?.contains?.(input))) {
      notifySubmitAfterProvider('form_submit');
    }
  };
  // Puente MAIN→ISOLATED para endpoint-heartbeat-isolated.js: ese script
  // corre en ISOLATED y no puede leer __auroraProviderSnapshot directo (vive
  // en el globalThis de MAIN). Sin esto, el heartbeat de un pane embebido en
  // el sidepanel nunca podía identificarse (Chrome no le da sender.tab a
  // esos mensajes) y el pane quedaba invisible para AuroraEndpointRegistry.
  const onHeartbeatSnapshotRequest = event => {
    if (event.source !== window || event.data?.type !== 'AURORA_ENDPOINT_HEARTBEAT_SNAPSHOT_REQUEST') return;
    const respuesta = globalThis.__auroraProviderSnapshot?.({ includeText: false })
      || { ok: false, error: 'snapshot no disponible' };
    window.postMessage({
      type: 'AURORA_ENDPOINT_HEARTBEAT_SNAPSHOT_RESPONSE',
      requestId: event.data.requestId, ...respuesta,
    }, '*');
  };
  window.addEventListener('message', onMessage);
  window.addEventListener('message', onHeartbeatSnapshotRequest);
  document.addEventListener('click', onInteraction, true);
  document.addEventListener('keydown', onInteraction, true);
  document.addEventListener('submit', onFormSubmit, true);

  if (providerRetryEnabled) {
    providerRetryObserver = new MutationObserver(() => queueProviderRetryCheck('provider_error_mutation'));
    providerRetryObserver.observe(document.body || document.documentElement, {
      childList: true, subtree: true, characterData: true, attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden'],
    });
    queueProviderRetryCheck('provider_error_install');
  }


  const installation = {
    build: BUILD,
    eventDriven, activityDriven,
    rearm,
    notifySubmit,
    snapshot,
    stats: () => ({
      ...stats, active: Boolean(active), generationId: active?.id || null,
      controlRoot: null, controlConnected: false,
      ...(providerRetryEnabled ? {
        providerRetries: providerRetryStats.retries,
        providerRetryExhausted: providerRetryStats.exhausted,
        providerRetryState,
      } : {}),
    }),
    dispose(reason = 'dispose') {
      if (disposed) return;
      disposed = true;
      if (active) stopActiveObservers(active);
      active = null;
      window.removeEventListener('message', onMessage);
      window.removeEventListener('message', onHeartbeatSnapshotRequest);
      document.removeEventListener('click', onInteraction, true);
      document.removeEventListener('keydown', onInteraction, true);
      document.removeEventListener('submit', onFormSubmit, true);
      resetProviderRetry();
      try { providerRetryObserver?.disconnect(); } catch (_) {}
      providerRetryObserver = null;

      emit('disposed', { reason });
      if (globalThis.__auroraProviderLifecycle === installation) delete globalThis.__auroraProviderLifecycle;
    },
  };
  globalThis.__auroraProviderLifecycle = installation;
  globalThis.__auroraProviderLifecycleState = () => installation.stats();
  globalThis.__auroraProviderSnapshot = options => ({
    ok: true, snapshot: snapshot(options || {}),
  });
  rearm('install');
})();
