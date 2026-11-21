(() => {
  'use strict';

  // Transporte CDP para el relay: entrega texto/submit/lectura a un iframe de
  // proveedor SIN depender de su foco. El transporte DOM actual
  // (relay-utils.js: execCommand, pasteFiles, dispatchEnter) sólo funciona con
  // el iframe enfocado, y eso es lo que obliga a mantener visibles los panes
  // cloud. Por CDP no hace falta: probado en vivo contra DeepSeek (textarea) y
  // Gemini (contenteditable), ciclo completo con hasFocus()=false.
  //
  // Diseño, PoC y plan por fases: deml/docs/ideas/cdp-transport.md
  //
  // TARGETING — resuelto y medido 2026-08-14, no reinventarlo:
  // - Runtime.evaluate sobre {tabId} corre en el frame principal, NO en el
  //   iframe del proveedor. Y Runtime.enable sobre ese tabId devuelve UN solo
  //   contexto: con site-isolation cada iframe cross-origin vive en otro
  //   proceso. La vía contextId NO sirve.
  // - El sidepanel NO es una tab: chrome.tabs.query no lo ve cuando corre como
  //   panel lateral real, así que no hay tabId al que adjuntarse.
  // - Lo que SÍ funciona: chrome.debugger.getTargets() lista los iframes de
  //   los proveedores con su propio id, y chrome.debugger.attach acepta
  //   {targetId}. Se adjunta DIRECTO al iframe, sin pasar por el sidepanel y
  //   sin Target.attachToTarget ni sesiones anidadas.

  const adjuntados = new Set(); // `tab:<id>` / `target:<id>` con attach activo
  const targetPorPane = new Map(); // paneId -> targetId exacto del iframe/other
  const propios = new Set(); // attaches creados por este módulo
  const leases = new Map(); // source key -> idle detach timer
  // Screencasts 2x2 que mantienen a un pane embebido fuera del throttling
  // geométrico de Chromium. Key = claveSource. Se paran en el detach.
  const screencastsActivos = new Set();
  const _screencastAck = (src, method, params) => {
    if (method !== 'Page.screencastFrame') return;
    try { chrome.debugger.sendCommand(src, 'Page.screencastFrameAck', { sessionId: params?.sessionId }); } catch (_) {}
  };
  async function detenerScreencast(source) {
    const clave = claveSource(source);
    if (!screencastsActivos.has(clave)) return;
    screencastsActivos.delete(clave);
    try { await chrome.debugger.sendCommand(source, 'Page.stopScreencast'); } catch (_) {}
    if (!screencastsActivos.size) {
      try { chrome.debugger.onEvent.removeListener(_screencastAck); } catch (_) {}
    }
  }
  // El borde visual vive en el dominio CDP Overlay, no en el DOM de la página.
  // Así no depende del CSP/Shadow DOM del proveedor ni introduce mutaciones que
  // puedan confundirse con actividad del modelo. `debug` tiene prioridad sobre
  // `watch`; al terminar una tool se restaura automáticamente el borde de watch.
  const indicatorOverlays = new Map(); // source key -> { watch, debug }
  // 2.5 s soltaba el debugger entre dos mensajes de la misma charla: cada envío
  // pagaba un attach frío (~4 s de "temporizador" antes de que el texto llegue
  // al iframe). 15 s cubre el ida y vuelta de una conversación y el poll de
  // espejo (12 s) mantiene caliente el pane activo. Un pausa real igual libera.
  const LEASE_IDLE_MS = 15000;

  const claveSource = source => Number.isInteger(source?.tabId)
    ? `tab:${source.tabId}`
    : `target:${String(source?.targetId || '')}`;

  chrome.debugger.onDetach.addListener((source, reason) => {
    const clave = claveSource(source);
    const paneIds = [];
    if (source?.targetId) {
      for (const [paneId, targetId] of targetPorPane) {
        if (targetId === String(source.targetId)) paneIds.push(String(paneId));
      }
    }
    screencastsActivos.delete(clave);
    if (!screencastsActivos.size) { try { chrome.debugger.onEvent.removeListener(_screencastAck); } catch (_) {} }
    adjuntados.delete(clave);
    propios.delete(clave);
    const timer = leases.get(clave);
    if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
    leases.delete(clave);
    indicatorOverlays.delete(clave);
    if (source?.targetId) {
      for (const paneId of paneIds) targetPorPane.delete(paneId);
    }
    // El botón nativo de Chrome para cancelar debugging produce
    // reason='canceled_by_user'. Notificar al supervisor permite abortar el
    // turno en vez de que el siguiente poll vuelva a adjuntar CDP.
    if (reason === 'canceled_by_user') {
      try { globalThis.__auroraCdpUserDetach?.({ source: { ...source }, reason, paneIds: paneIds.map(key => key.split('\n').at(-1)) }); } catch (_) {}
    }
  });

  async function targetPara(urlFragment, targetUrl = '', locator = {}) {
    // Una solicitud originada en una pestaña normal ya trae tabId. Usarlo es
    // la única selección inequívoca cuando también existe un iframe Aurora
    // del mismo proveedor. No se busca por host ni se adivina conversación.
    if (Number.isInteger(locator?.tabId) && locator.tabId >= 0) {
      return {
        ok: true, source: { tabId: locator.tabId },
        targetId: null, tabId: locator.tabId, url: String(targetUrl || ''),
      };
    }
    if (locator?.targetId) {
      return {
        ok: true, source: { targetId: String(locator.targetId) },
        targetId: String(locator.targetId), tabId: null, url: String(targetUrl || ''),
      };
    }
    const fragment = String(urlFragment || '').trim();
    if (!fragment) return { ok: false, error: 'urlFragment vacío' };
    const wanted = String(targetUrl || '').trim();
    const paneId = String(locator?.paneId || '').trim();
    const surfaceInstanceId = String(locator?.surfaceInstanceId || '').trim();
    const paneKey = surfaceInstanceId ? `${surfaceInstanceId}\n${paneId}` : paneId;
    let cachedId = '';
    if (paneId) {
      cachedId = String(targetPorPane.get(paneKey) || '');
      // Hot path del watcher: mientras el target exacto sigue adjunto no pedir
      // chrome.debugger.getTargets() en cada poll. Si el iframe navega/muere,
      // sendCommand falla y el cache se invalida para resolverlo de nuevo.
      if (cachedId && adjuntados.has(`target:${cachedId}`)) {
        return {
          ok: true, source: { targetId: cachedId },
          targetId: cachedId, tabId: null, url: String(targetUrl || ''), paneId,
        };
      }
    }
    const targets = await chrome.debugger.getTargets();
    if (paneId) {
      const cached = cachedId && targets.find(target => String(target.id) === cachedId);
      if (cached && String(cached.url || '').includes(fragment)) {
        return {
          ok: true, source: { targetId: String(cached.id) },
          targetId: String(cached.id), tabId: null, url: cached.url, paneId,
        };
      }
      targetPorPane.delete(paneKey);

      // Chrome publica los iframes del sidepanel como `other` en algunas
      // versiones y como `iframe` en otras. La URL no alcanza: dos sesiones
      // nuevas del mismo proveedor comparten exactamente la home. Cada relay
      // publica su paneId dentro del target; ésa es la identidad autoritativa.
      const candidates = targets.filter(target => !Number.isInteger(target?.tabId)
        && ['iframe', 'other'].includes(String(target?.type || ''))
        && String(target.url || '').includes(fragment));
      // Probar los candidatos EN PARALELO. En serie, con 2-3 panes del mismo
      // proveedor, cada envío frío pagaba attach+eval+detach de los que no
      // eran (~1 s c/u) antes de dar con el correcto: el "temporizador" de
      // 3-7 s que se sentía como congelamiento. Se ataca a todos a la vez,
      // gana el que reporta el paneId pedido, el resto se libera.
      const probes = candidates.map(async candidate => {
        const source = { targetId: String(candidate.id) };
        const clave = claveSource(source);
        const yaEraPropio = propios.has(clave);
        const attach = await asegurarAttach(source);
        if (!attach.ok) return null;
        const liberarProbe = async () => {
          if (yaEraPropio || !attach.owned) return;
          const timer = leases.get(clave);
          if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
          leases.delete(clave);
          propios.delete(clave);
          adjuntados.delete(clave);
          try { await chrome.debugger.detach(source); } catch (_) {}
        };
        try {
          const result = await chrome.debugger.sendCommand(source, 'Runtime.evaluate', {
            expression: `JSON.stringify(globalThis.__auroraRelaySurfaceContext?.() || null)`,
            returnByValue: true,
          });
          const context = JSON.parse(result?.result?.value || 'null');
          if (String(context?.paneId || '') !== paneId
              || (surfaceInstanceId && String(context?.surfaceInstanceId || '') !== surfaceInstanceId)) {
            return { match: false, liberarProbe };
          }
          return { match: true, source, candidate };
        } catch (_) {
          return { match: false, liberarProbe };
        }
      });
      const resultados = await Promise.all(probes);
      const ganador = resultados.find(r => r?.match);
      // Liberar todos los que no ganaron.
      await Promise.all(resultados
        .filter(r => r && !r.match && r.liberarProbe)
        .map(r => r.liberarProbe().catch(() => {})));
      if (ganador) {
        targetPorPane.set(paneKey, String(ganador.candidate.id));
        return {
          ok: true, source: ganador.source,
          targetId: String(ganador.candidate.id), tabId: null,
          url: ganador.candidate.url, paneId,
        };
      }
      // Con paneId nunca degradar a "cualquier ChatGPT": un fallo visible es
      // recuperable; mandar el prompt a otra conversación no lo es.
      return { ok: false, error: `sin target CDP para la sesión "${paneId}"`, paneId };
    }
    // Cuando hay una tab visible y uno o más iframes del mismo proveedor, el
    // host por sí solo no identifica la conversación. Preferimos la URL real
    // del pane; sólo usamos el fragmento como respaldo para sesiones antiguas
    // que todavía no publican su URL.
    const elegir = lista => lista.find(target => target?.type === 'iframe') || lista[0];
    const raizConversacion = raw => {
      try {
        const url = new URL(raw);
        // Los proveedores cambian únicamente el id de conversación después
        // del primer envío. Conservamos la ruta que identifica al GPT/app.
        const path = url.pathname
          .replace(/\/c\/[^/]+.*$/i, '')
          .replace(/\/a\/chat\/s\/[^/]+.*$/i, '/');
        return `${url.origin}${path}`.replace(/\/$/, '');
      } catch (_) { return ''; }
    };
    const iframesProveedor = targets.filter(target => target?.type === 'iframe'
      && String(target.url || '').includes(fragment));
    const info = (wanted && elegir(targets.filter(target => String(target.url || '') === wanted)))
      || (wanted && elegir(targets.filter(target => {
        const actual = String(target.url || '');
        try { return new URL(actual).origin + new URL(actual).pathname === new URL(wanted).origin + new URL(wanted).pathname; }
        catch (_) { return actual.startsWith(wanted); }
      })))
      // El propio proveedor cambia /c/<id> después del primer envío. El URL
      // guardado por Aurora queda momentáneamente atrás; recuperar sólo entre
      // targets iframe del mismo host evita caer en la tab normal y permite
      // seguir la conversación que acaba de navegar.
      || (wanted && elegir(iframesProveedor.filter(target =>
        raizConversacion(target.url) === raizConversacion(wanted))))
      // El host solo es inequívoco si Aurora mantiene un único iframe de ese
      // proveedor. Con varias sesiones nunca adivinamos: cada una debe llegar
      // por su targetUrl/raíz para evitar cruces de conversación.
      || (wanted && iframesProveedor.length === 1 && iframesProveedor[0])
      || (!wanted && elegir(targets.filter(target => String(target.url || '').includes(fragment))));
    if (!info) return { ok: false, error: `sin target que contenga "${fragment}"` };
    return {
      ok: true, source: { targetId: info.id },
      targetId: info.id, tabId: null, url: info.url,
    };
  }

  // DESPERTAR — un iframe parqueado (fuera de vista, sin foco) es congelado o
  // throttleado por Chromium: sus timers se estiran, su render se detiene y el
  // framework del proveedor no llega a procesar el submit. Se veía como que el
  // mensaje "se enviaba" pero el sitio nunca reaccionaba (DeepSeek era el caso
  // claro). Estos tres comandos lo devuelven a estado activo SIN mover el pane
  // ni robarle el foco a Aurora:
  //   - setWebLifecycleState('active') saca al frame de frozen/discarded.
  //   - setFocusEmulationEnabled hace que el sitio se crea enfocado y visible,
  //     que es lo que miran los heurísticos de throttling.
  //   - setIdleOverride evita que lo traten como máquina inactiva.
  // Son idempotentes: se re-aplican en cada attach, que es barato.
  async function despertar(source) {
    globalThis.__auroraDebugLog?.('despertar_start', { source });
    const intentar = async (metodo, params) => {
      try { await chrome.debugger.sendCommand(source, metodo, params); return true; }
      catch (_) { return false; }   // no todos los targets soportan todos
    };
    await intentar('Page.enable');
    // Page.setWebLifecycleState sólo corre en top-level: para un pane embebido
    // (iframe cross-origin) falla y el iframe queda throttleado por Chromium
    // cuando no intersecta el viewport (parked con clip). insertText/evaluate
    // sobre un iframe throttleado tardan SEGUNDOS — el "temporizador" que se
    // sentía como congelamiento. startScreencast fuerza a Chromium a componer
    // frames de ese target aunque esté oculto: lo saca del throttling sin
    // traerlo al frente ni robar foco. Lo paramos enseguida; el efecto
    // anti-throttle dura lo suficiente para el turno.
    const lifecycleOk = await intentar('Page.setWebLifecycleState', { state: 'active' });
    if (!lifecycleOk && !Number.isInteger(source?.tabId)) {
      // Screencast persistente 2x2: Chromium debe componer frames de este
      // target mientras esté activo -> lo saca del throttling geométrico sin
      // traerlo al frente. Se detiene en el detach (renovarLease/onDetach).
      const clave = claveSource(source);
      if (!screencastsActivos.has(clave)) {
        const ok = await intentar('Page.startScreencast', { format: 'jpeg', quality: 1, maxWidth: 2, maxHeight: 2, everyNthFrame: 30 });
        if (ok) {
          screencastsActivos.add(clave);
          // Chrome exige ackear cada frame o deja de emitirlos (y de componer).
          try {
            chrome.debugger.onEvent.addListener(_screencastAck);
          } catch (_) {}
        }
      }
    }
    globalThis.__auroraDebugLog?.('despertar_lifecycle_done', { source });
    await intentar('Emulation.setFocusEmulationEnabled', { enabled: true });
    await intentar('Emulation.setIdleOverride', { isUserActive: true, isScreenUnlocked: true });
    globalThis.__auroraDebugLog?.('despertar_done', { source });
  }

  function renovarLease(source) {
    const clave = claveSource(source);
    if (!propios.has(clave) || typeof setTimeout !== 'function') return;
    const anterior = leases.get(clave);
    if (anterior && typeof clearTimeout === 'function') clearTimeout(anterior);
    // Un indicador activo representa una operación CDP viva. No soltar el
    // debugger por el TTL de 2.5 s mientras el borde está encendido: durante
    // una tool larga el watcher espera al backend y no renueva snapshots.
    const visual = indicatorOverlays.get(clave);
    if (visual?.watch || visual?.debug) {
      leases.delete(clave);
      return;
    }
    leases.set(clave, setTimeout(async () => {
      leases.delete(clave);
      if (!propios.has(clave)) return;
      propios.delete(clave);
      adjuntados.delete(clave);
      await detenerScreencast(source);
      try { await chrome.debugger.detach(source); } catch (_) {}
    }, LEASE_IDLE_MS));
  }

  async function asegurarAttach(source) {
    const clave = claveSource(source);
    if (adjuntados.has(clave)) {
      renovarLease(source);
      return { ok: true, alreadyAttached: true, owned: propios.has(clave) };
    }
    let owned = false;
    try {
      globalThis.__auroraDebugLog?.('attach_fresh_before', { source });
      await chrome.debugger.attach(source, '1.3');
      globalThis.__auroraDebugLog?.('attach_fresh_after', { source });
      owned = true;
    } catch (error) {
      // Si otro subsistema ya tiene el target, podemos usarlo, pero jamás
      // debemos considerarlo propio ni hacer detach después.
      if (!String(error?.message || '').includes('already attached')) {
        return { ok: false, error: error?.message || String(error) };
      }
    }
    adjuntados.add(clave);
    if (owned) propios.add(clave);
    renovarLease(source);
    if (owned) await despertar(source);
    return { ok: true, alreadyAttached: !owned, owned };
  }

  async function evaluarEnFrame(urlFragment, expression, targetUrl = '', locator = {}, timeoutMs = EVAL_TIMEOUT_MS) {
    const target = await targetPara(urlFragment, targetUrl, locator);
    if (!target.ok) return target;

    const attach = await asegurarAttach(target.source);
    if (!attach.ok) return attach;

    try {
      const result = await evaluarConTimeout(
        target.source,
        { expression, returnByValue: true, awaitPromise: true },
        timeoutMs,
      );
      if (result?.exceptionDetails) {
        const detail = result.exceptionDetails;
        return { ok: false, error: detail.exception?.description || detail.text || 'exception' };
      }
      return { ok: true, value: result?.result?.value };
    } catch (error) {
      // El iframe pudo navegar o recrearse: soltamos el target para que el
      // próximo intento vuelva a resolverlo en vez de reusar uno muerto.
      const clave = claveSource(target.source);
      adjuntados.delete(clave);
      propios.delete(clave);
      if (target.targetId) {
        for (const [cachedPaneId, cachedTargetId] of targetPorPane) {
          if (String(cachedTargetId) === String(target.targetId)) targetPorPane.delete(cachedPaneId);
        }
      }
      const timer = leases.get(clave);
      if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
      leases.delete(clave);
      return { ok: false, error: error?.message || String(error) };
    }
  }

  // Ring buffer + poda de detached + auto-restaurado al capturar __pmView:
  // ChatGPT crea MutationObservers sin parar y un array sin tope pinnea sus
  // targets/closures y filtra nodos detached para siempre (RAM del renderer
  // trepando toda la sesión). Sólo se retiene el observer que mira DIRECTO al
  // composer ProseMirror.
  const CHATGPT_CAPTURE_PATCH_JS = `
    (() => {
      if (window.__auroraPmProbeInstalled) return;
      window.__auroraPmProbeInstalled = true;
      var MAX = 16;
      var Original = window.MutationObserver;
      var captured = [];
      window.__auroraPmCaptured = captured;
      function podar() {
        for (var i = captured.length - 1; i >= 0; i--) {
          var t = captured[i] && captured[i].target;
          if (t && t.isConnected === false) captured.splice(i, 1);
        }
        while (captured.length > MAX) captured.shift();
      }
      var instalado = true;
      function restaurar() {
        if (!instalado) return;
        instalado = false;
        try { window.MutationObserver = Original; } catch (e) {}
        captured.length = 0;
      }
      function AuroraMutationObserver(callback) {
        var instance = new Original(callback);
        var observe = instance.observe.bind(instance);
        instance.observe = function(target, options) {
          if (instalado && target instanceof Element) {
            var rel = (target.classList && target.classList.contains('ProseMirror'))
              || target.id === 'prompt-textarea'
              || (target.closest && target.closest('#prompt-textarea, .ProseMirror'));
            if (rel) {
              var old = captured.findIndex(function(item) { return item.target === target && item.callback === callback; });
              if (old >= 0) captured.splice(old, 1);
              captured.push({ target: target, callback: callback });
              podar();
            }
          }
          return observe(target, options);
        };
        return instance;
      }
      AuroraMutationObserver.prototype = Original.prototype;
      window.MutationObserver = AuroraMutationObserver;
      var pv;
      try {
        Object.defineProperty(window, '__pmView', {
          configurable: true,
          get: function() { return pv; },
          set: function(v) { pv = v; if (v && v.dispatch) setTimeout(restaurar, 0); },
        });
      } catch (e) {
        var iv = setInterval(function() {
          if (window.__pmView && window.__pmView.dispatch) { clearInterval(iv); restaurar(); }
        }, 2000);
      }
    })();
  `;

  const mismaFuente = (a, b) => claveSource(a) === claveSource(b);
  const esperar = ms => new Promise(resolve => setTimeout(resolve, ms));

  // chrome.debugger.sendCommand no acepta timeout. Con awaitPromise:true, si el
  // promise evaluado en el sitio nunca resuelve —adapter colgado en un waitFor
  // (p. ej. attachFiles esperando una subida que no llega), o el main thread
  // del proveedor bloqueado— la evaluación quedaba pendiente para siempre y con
  // ella todo el ciclo de Aurora: HUD "procesando" sin fin, botón Stop muerto,
  // reprocesar que no reacciona. El race corta la espera; la evaluación real
  // puede seguir viva en el sitio, pero Aurora recupera el control y libera el
  // target para el próximo intento.
  const EVAL_TIMEOUT_MS = 30_000;          // lecturas/escrituras semánticas: ms de trabajo real
  const EVAL_TIMEOUT_ATTACH_MS = 135_000;  // op:'attach' espera la subida (waitFor 120s + margen)
  function evaluarConTimeout(source, params, timeoutMs = EVAL_TIMEOUT_MS) {
    let timer = null;
    const limite = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Runtime.evaluate excedió ${timeoutMs}ms`)),
        Math.max(1000, Number(timeoutMs) || EVAL_TIMEOUT_MS),
      );
    });
    return Promise.race([
      chrome.debugger.sendCommand(source, 'Runtime.evaluate', params),
      limite,
    ]).finally(() => { if (timer) clearTimeout(timer); });
  }

  const evaluarValor = async (source, expression, timeoutMs) => {
    const result = await evaluarConTimeout(source, {
      expression, returnByValue: true, awaitPromise: true,
    }, timeoutMs);
    if (result?.exceptionDetails) {
      const detail = result.exceptionDetails;
      throw new Error(detail.exception?.description || detail.text || 'Runtime.evaluate exception');
    }
    return result?.result?.value;
  };

  // ChatGPT no publica su EditorView. El parche MAIN/document_start del relay
  // registra los MutationObserver creados por ProseMirror y un breakpoint
  // revela el `this.view` real de su DOMObserver. Esta operación JAMÁS navega:
  // recargar aquí destruye el watcher y convierte una entrega en un loop.
  async function asegurarChatgptEditorView(target) {
    const status = await evaluarValor(target.source, `(() => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      const input = p?.observe?.getInput?.();
      return {
        chatgpt: p?.id === 'chatgpt',
        required: p?.id === 'chatgpt' && input?.getAttribute?.('contenteditable') === 'true',
        ready: !!(window.__pmView?.state?.tr && typeof window.__pmView?.dispatch === 'function'),
      };
    })()`);
    if (!status?.chatgpt || !status.required || status.ready) {
      return { ok: true, required: Boolean(status?.required), reloaded: false };
    }
    if (!chrome.debugger.onEvent?.addListener) {
      return { ok: false, error: 'Debugger.onEvent no disponible para capturar EditorView' };
    }

    // La captura puede incluir un reload y esperar la reconstrucción del
    // composer. Suspender el TTL evita que el lease de 2.5 s desadjunte el
    // mismo target a mitad del breakpoint.
    const clave = claveSource(target.source);
    const leaseAnterior = leases.get(clave);
    if (leaseAnterior && typeof clearTimeout === 'function') clearTimeout(leaseAnterior);
    leases.delete(clave);

    let listener = null;
    try {
      await chrome.debugger.sendCommand(target.source, 'Runtime.enable');
      await chrome.debugger.sendCommand(target.source, 'Debugger.enable');
      // Compatibilidad con documentos que ya estaban abiertos cuando se
      // actualizó Aurora. Instalar el probe tarde puede ayudar si ChatGPT
      // remonta el editor naturalmente, pero nunca forzamos esa navegación.
      await evaluarValor(target.source, CHATGPT_CAPTURE_PATCH_JS).catch(() => null);

      const candidatos = await evaluarValor(target.source, `(() => {
        const input = document.querySelector('#prompt-textarea')
          || document.querySelector('[contenteditable="true"].ProseMirror');
        return (window.__auroraPmCaptured || []).map((item, index) => ({
          index, direct: item.target === input,
        })).filter(item => item.direct).map(item => item.index);
      })()`);
      if (!Array.isArray(candidatos) || !candidatos.length) {
        return {
          ok: false,
          error: 'ChatGPT abrió antes del probe de Aurora; recarga manualmente esa conversación una sola vez',
          needsManualReload: true,
        };
      }

      let capturado = false;
      let manejandoPausa = false;
      listener = async (source, method, params) => {
        if (method !== 'Debugger.paused' || !mismaFuente(source, target.source) || manejandoPausa) return;
        manejandoPausa = true;
        try {
          const frame = params?.callFrames?.[0];
          if (frame?.callFrameId) {
            const result = await chrome.debugger.sendCommand(target.source, 'Debugger.evaluateOnCallFrame', {
              callFrameId: frame.callFrameId,
              expression: `(() => {
                if (this?.view?.state?.tr && typeof this.view.dispatch === 'function') {
                  window.__pmView = this.view;
                  return true;
                }
                return false;
              })()`,
              returnByValue: true,
            });
            capturado = result?.result?.value === true;
          }
        } catch (_) {
        } finally {
          try { await chrome.debugger.sendCommand(target.source, 'Debugger.resume'); } catch (_) {}
          manejandoPausa = false;
        }
      };
      chrome.debugger.onEvent.addListener(listener);

      for (const index of candidatos) {
        const fn = await chrome.debugger.sendCommand(target.source, 'Runtime.evaluate', {
          expression: `window.__auroraPmCaptured[${Number(index)}]?.callback`,
          returnByValue: false,
        });
        const objectId = fn?.result?.objectId;
        if (!objectId) continue;
        const props = await chrome.debugger.sendCommand(target.source, 'Runtime.getProperties', {
          objectId, ownProperties: false,
        });
        const location = props?.internalProperties?.find(item => item.name === '[[FunctionLocation]]')?.value?.value;
        if (!location?.scriptId) continue;
        const breakpoint = await chrome.debugger.sendCommand(target.source, 'Debugger.setBreakpoint', {
          location: {
            scriptId: location.scriptId,
            lineNumber: Number(location.lineNumber || 0),
            columnNumber: Number(location.columnNumber || 0),
          },
        });
        try {
          const trigger = chrome.debugger.sendCommand(target.source, 'Runtime.evaluate', {
            expression: `(() => {
              const input = document.querySelector('#prompt-textarea');
              if (!input) return false;
              const node = document.createTextNode('');
              input.appendChild(node); node.remove(); return true;
            })()`,
            returnByValue: true,
          });
          await Promise.race([trigger, esperar(3000)]);
        } finally {
          if (breakpoint?.breakpointId) {
            try {
              await chrome.debugger.sendCommand(target.source, 'Debugger.removeBreakpoint', {
                breakpointId: breakpoint.breakpointId,
              });
            } catch (_) {}
          }
        }
        if (capturado) break;
      }

      const ready = Boolean(await evaluarValor(target.source,
        `!!(window.__pmView?.state?.tr && typeof window.__pmView?.dispatch === 'function')`));
      return ready
        ? { ok: true, required: true, reloaded: true }
        : { ok: false, error: 'no se pudo capturar EditorView de ChatGPT' };
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    } finally {
      if (listener) {
        try { chrome.debugger.onEvent.removeListener(listener); } catch (_) {}
      }
      try { await chrome.debugger.sendCommand(target.source, 'Debugger.disable'); } catch (_) {}
      renovarLease(target.source);
    }
  }

  // Las ops se resuelven contra el adaptador V2 ya cargado en el frame: este
  // módulo es transporte, no duplica selectores por proveedor.
  const OPS = Object.freeze({
    // text/submit tienen transacciones especiales en deliver(): usan el modelo
    // real del editor y el submit semántico del adapter, nunca CDP Input.*.
    text: () => `JSON.stringify({ ok: false, error: 'text_requires_provider_model' })`,


    // Igual que op:'text': marcar __auroraPreserveFocus alrededor de la
    // llamada es lo que le dice a pasteFiles/insertText que no hagan
    // input.focus(). Sin este wrapper, un adjunto entregado en frío (tab
    // atrás) le robaba el foco real de pantalla al usuario en cada imagen,
    // aunque relay-utils.js ya supiera respetar la bandera -- acá nunca se
    // llegaba a levantarla.
    attach: payload => `(async () => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!p) return JSON.stringify({ ok: false, error: 'sin proveedor' });
      if (typeof p.act?.attachFiles !== 'function') {
        return JSON.stringify({ ok: false, error: 'proveedor sin attachFiles' });
      }
      window.__auroraPreserveFocus = (Number(window.__auroraPreserveFocus) || 0) + 1;
      try {
        const payload = ${JSON.stringify(payload || {})};
        const ok = await Promise.resolve(p.act.attachFiles(payload));
        return JSON.stringify({ ok: !!ok });
      } catch (error) {
        return JSON.stringify({ ok: false, error: error?.message || String(error) });
      } finally {
        window.__auroraPreserveFocus = Math.max(0, (Number(window.__auroraPreserveFocus) || 1) - 1);
      }
    })()`,

    submit: () => `JSON.stringify({ ok: false, error: 'submit_requires_provider_action' })`,

    // Los ops debug_indicator[_clear] / debug_watch_indicator[_clear] se
    // resuelven en deliver() vía setIndicatorOverlay() -> paintIndicatorOverlay()
    // (marco shadow-DOM, ver indicatorFrameExpression). No pasan por OPS[op].

    stop: () => `(async () => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!p) return JSON.stringify({ ok: false, error: 'sin proveedor' });
      try {
        const ok = await Promise.resolve(p.act?.stopGeneration?.());
        return JSON.stringify({ ok: !!ok });
      } catch (error) {
        return JSON.stringify({ ok: false, error: error?.message || String(error) });
      }
    })()`,

    regenerate: payload => `(async () => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!p) return JSON.stringify({ ok: false, error: 'sin proveedor' });
      if (typeof p.act?.regenerateLast !== 'function') return JSON.stringify({ ok: false, error: 'regenerar no soportado por este proveedor' });
      try { return JSON.stringify({ ok: !!(await Promise.resolve(p.act.regenerateLast(${JSON.stringify(payload || {})}))) }); }
      catch (error) { return JSON.stringify({ ok: false, error: error?.message || String(error) }); }
    })()`,

    edit_turn: payload => `(async () => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!p) return JSON.stringify({ ok: false, error: 'sin proveedor' });
      if (typeof p.act?.editTurn !== 'function') return JSON.stringify({ ok: false, error: 'editar no soportado por este proveedor' });
      try { return JSON.stringify({ ok: !!(await Promise.resolve(p.act.editTurn(${JSON.stringify(payload || {})}))) }); }
      catch (error) { return JSON.stringify({ ok: false, error: error?.message || String(error) }); }
    })()`,

    answer_now: () => `(async () => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!p) return JSON.stringify({ ok: false, error: 'sin proveedor' });
      if (typeof p.act?.answerNow !== 'function') return JSON.stringify({ ok: false, error: 'answer now no soportado por este proveedor' });
      try { return JSON.stringify({ ok: !!(await Promise.resolve(p.act.answerNow())) }); }
      catch (error) { return JSON.stringify({ ok: false, error: error?.message || String(error) }); }
    })()`,

    new_conversation: () => `(async () => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!p) return JSON.stringify({ ok: false, error: 'sin proveedor' });
      if (typeof p.act?.startNewConversation !== 'function') return JSON.stringify({ ok: false, error: 'nuevo chat no soportado por este proveedor' });
      try { return JSON.stringify({ ok: !!(await Promise.resolve(p.act.startNewConversation())) }); }
      catch (error) { return JSON.stringify({ ok: false, error: error?.message || String(error) }); }
    })()`,

    register_internal: payload => `(() => {
      const text = ${JSON.stringify(String(payload || ''))};
      try {
        const sign = value => {
          const clean = String(value || '').replace(/\\r\\n?/g, '\\n').trim();
          let hash = 5381;
          for (let i = 0; i < clean.length; i++) hash = ((hash << 5) + hash) ^ clean.charCodeAt(i);
          return ((hash >>> 0).toString(36) + ':' + clean.length);
        };
        const fallbackRegister = value => {
          // Un relay anterior a relay-core.js no publica el registrador. El
          // mismo ledger de sessionStorage evita que el espejo CDP reincorpore
          // la cápsula de compactación como si fuera un mensaje del usuario.
          const key = 'aurora_internal_deliveries_v1';
          const now = Date.now();
          let entries = [];
          try { entries = JSON.parse(sessionStorage.getItem(key) || '[]') || []; } catch (_) {}
          entries = entries.filter(item => item?.firma && now - Number(item.ts || 0) < 30 * 60 * 1000);
          const firma = sign(value);
          if (!entries.some(item => item.firma === firma)) entries.push({ firma, ts: now, requestId: 'cloud-compaction' });
          sessionStorage.setItem(key, JSON.stringify(entries.slice(-200)));
          return firma;
        };
        const register = globalThis.__auroraRelayInternalDelivery?.register || fallbackRegister;
        const firma = register(text, { requestId: 'cloud-compaction' });
        return JSON.stringify({ ok: true, registered: !!firma, firma: firma || '' });
      } catch (error) {
        return JSON.stringify({ ok: false, error: error?.message || String(error) });
      }
    })()`,

    read: () => `(() => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!p) return JSON.stringify({ ok: false, error: 'sin proveedor' });
      // Materializar el final de la conversación antes de leer. ChatGPT
      // virtualiza su lista: con el pane parqueado el turno nuevo existe (el
      // contador sube de 6 a 7) pero su texto no se renderiza, así que el
      // adaptador devolvía el texto del turno ANTERIOR — y esa respuesta vieja
      // se guardaba como si fuera la nueva. Medido en vivo contra chatgpt.com.
      try {
        const lista = p.observe?.getAssistantTurns?.() || [];
        const ultimo = Array.from(lista).pop();
        // scrollIntoView atraviesa los ancestros del iframe y mueve también
        // el slider de Aurora en cada lectura. Sólo materializar placeholders
        // vacíos y desplazar el scroller del proveedor, nunca el host.
        let cont = !String(ultimo?.textContent || '').trim() ? ultimo?.parentElement : null;
        for (let i = 0; i < 12 && cont; i += 1) {
          if (cont.clientHeight > 0 && cont.scrollHeight > cont.clientHeight + 20
              && /^(auto|scroll)$/.test(getComputedStyle(cont).overflowY)) {
            cont.scrollTop = cont.scrollHeight;
            break;
          }
          cont = cont.parentElement;
        }
      } catch (_) { /* si no se puede, seguimos con la lectura normal */ }
      // getLatestAssistant() puede saltarse el placeholder vacío que ChatGPT
      // crea al comenzar un turno y devolver la respuesta anterior. La lista
      // ordenada sí conserva ese turno: leer el último elemento evita que una
      // solicitud nueva herede texto viejo mientras todavía está generando.
      const listaTurnos = p.observe?.getAssistantTurns?.() || [];
      const turno = Array.from(listaTurnos).pop() || p.observe?.getLatestAssistant?.();
      // turnos: cuántas respuestas del asistente hay. Comparar sólo el TEXTO
      // contra un baseline falla cuando la respuesta nueva es idéntica a la
      // anterior (mismo prompt -> misma respuesta): parece que nunca contestó.
      // El contador distingue "otra vez lo mismo" de "todavía no contestó".
      let turnos = 0;
      try {
        turnos = Number(p.observe?.getAssistantTurnCount?.() || 0)
          || Number(listaTurnos?.length || 0)
          || (turno ? 1 : 0);
      } catch (_) { turnos = Number(listaTurnos?.length || 0) || (turno ? 1 : 0); }
            let usuarios = 0;
      let userTurnId = '';
      try {
        usuarios = Number(p.observe?.getUserTurnCount?.() || 0);
        const ultimoUsuario = Array.from(p.observe?.getUserTurns?.() || []).at(-1);
        userTurnId = String(p.observe?.getTurnId?.(ultimoUsuario) || '');
      } catch (_) {}

      // firmas: huella corta de CADA respuesta del asistente presente ahora.
      // Comparar sólo contra "el último texto" no alcanza: ChatGPT no
      // incrementa su contador de turnos y su lista virtualizada devuelve
      // distinto texto según el momento, así que una respuesta VIEJA podía
      // parecer nueva y quedaba guardada como si fuera la contestación al
      // prompt recién enviado. Con el conjunto de firmas previas, algo sólo es
      // nuevo si su huella no estaba antes.
      const huella = s => {
        const t = String(s || '');
        let h = 0;
        for (let i = 0; i < t.length; i += 1) { h = (h * 31 + t.charCodeAt(i)) | 0; }
        return t.length + ':' + h;
      };
            let firmas = [];
      let mensajes = [];
      try {
        const lista = p.observe?.getAssistantTurns?.() || [];
        mensajes = Array.from(lista).slice(-32).map((t, index) => ({
          index,
          turnId: String(p.observe?.getTurnId?.(t) || ''),
          text: String(p.observe.readAssistant(t) || ''),
        }));
        firmas = mensajes.map(item => huella(item.text));
      } catch (_) { firmas = []; mensajes = []; }

      // Algunos builds de ChatGPT dejan innerText vacío aunque el markdown
      // ya esté materializado en el nodo (sobre todo en panes estacionados).
      // Mantener el lector del adaptador como primera opción, pero rescatar el
      // texto del turno sin inventar una respuesta para un placeholder vacío.
      let textoActual = turno ? String(p.observe.readAssistant(turno) || '') : '';
      if (!textoActual && turno) {
        const bruto = String(turno.textContent || '').trim();
        if (bruto) textoActual = bruto;
      }
      if (!firmas.length && textoActual) firmas = [huella(textoActual)];

      return JSON.stringify({
        ok: true,
        generando: !!p.observe?.isGenerating?.(),
        turnos,
        usuarios,
        turnId: String(p.observe?.getTurnId?.(turno) || ''),
        userTurnId,
        firmas,
        mensajes,
        texto: textoActual,

      });
    })()`,

    // Poll ligero mientras el proveedor está generando. No lee innerText,
    // Markdown, PREs, historial ni valida JSON: Runtime.evaluate corre en el
    // hilo principal del renderer y esas operaciones provocaban jank periódico
    // cuando se repetían varias veces por segundo sobre ChatGPT/Gemini.
    generation_state: () => `(() => {
      const driver = globalThis.__vigiliaContrato?.driverDe?.(location);
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!driver || !p) return JSON.stringify({ ok:false, error:'Vigilia/relay no disponible' });
      let generating = false;
      try { generating = Boolean(driver.estaGenerando?.()); } catch (_) {}
      return JSON.stringify({
        ok: true,
        provider: p.id,
        href: location.href,
        conversation: location.pathname,
        generating,
      });
    })()`,

    // Lectura autoritativa para Aurora Tools. Además del markdown producido
    // por el adaptador consulta el bloque real mediante adapter.codeBlock.
    // La validación sigue siendo la misma de Vigilia; CDP no conoce widgets,
    // selectores ni tipos de editor específicos de cada proveedor.
    tool_snapshot: () => `(async () => {
      const driver = globalThis.__vigiliaContrato?.driverDe?.(location);
      const validar = globalThis.__vigiliaValidar?.validar;
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!driver || typeof validar !== 'function' || !p) {
        return JSON.stringify({ ok: false, error: 'Vigilia/relay no disponible' });
      }
      const turnos = Array.from(driver.turnosDelModelo?.() || []);
      const turno = turnos.at(-1) || null;
      const turnIds = turnos.map(item => String(driver.idTurno?.(item) || '')).filter(Boolean);
      const scope = turno && p.id === 'chatgpt'
        ? (turno.closest?.('section[data-testid^="conversation-turn-"]') || turno)
        : turno;
      // El pane de ChatGPT puede estar parqueado por Aurora: en ese estado los
      // nodos de la respuesta final siguen montados, pero getClientRects() da
      // cero. Acotar al contenedor semántico del asistente permite leerlos sin
      // rescatar los <pre> del razonamiento, que son hermanos dentro del turno.
      const answerScope = p.id === 'chatgpt'
        ? (turno?.matches?.('[data-message-author-role="assistant"], [data-testid="conversation-turn-assistant"]')
          ? turno
          : scope?.querySelector?.('[data-message-author-role="assistant"], [data-testid="conversation-turn-assistant"]'))
        : scope;
      // "Worked for…"/"Trabajó…" colapsado esconde su contenido de innerText.
      // No es razonamiento en curso -- si está colapsado es porque la tool
      // nativa ya terminó -- así que abrirlo acá no rompe la regla de no
      // mutar razonamiento durante la captura automática. El click monta el
      // contenido async (React re-renderiza en el próximo tick, no en el
      // mismo evaluate) -- sin esta espera se sigue leyendo el botón vacío.
      if (p.id === 'chatgpt') {
        try {
          // El botón "Worked for…" es HERMANO del div de role=assistant, no
          // su descendiente -- buscarlo en answerScope siempre falla. scope
          // (la section entera del turno) sí lo contiene.
          if (p.observe?.expandNativeToolSummary?.(scope)) {
            await new Promise(resolve => setTimeout(resolve, 80));
          }
        } catch (_) {}
      }
      // ChatGPT: innerText no rinde cercos json — abajo se re-cerca cada <pre>
      // de la respuesta final, así una respuesta con varias tools se detecta
      // entera incluso si Aurora mantiene el pane parqueado.
      let texto = scope
        ? (p.id === 'chatgpt'
          ? String(scope.innerText || '')
          : String(driver.leerTurno?.(scope) || p.observe?.readAssistant?.(scope) || ''))
        : '';
      // ChatGPT puede borrar el turno entero al asentarse (tool escrita
      // dentro de un "pensamiento falso" que nunca debió ocultarse). Sólo
      // readAssistant conoce el rescate en vivo capturado mientras streameaba.
      if (scope && p.id === 'chatgpt' && !texto.trim()) {
        try { texto = String(p.observe?.readAssistant?.(turno) || ''); } catch (_) {}
      }
      let code = '';
      if (scope) {
        try {
          code = String(globalThis.__auroraRelayV2?.utils?.readConfiguredCodeBlock?.(
            answerScope || scope, p.codeBlock,
          ) || '').trim();
        } catch (_) {}
      }
      const compact = value => String(value || '').replace(/\\s+/g, '');
      const FENCE = String.fromCharCode(96, 96, 96);
      const NL = String.fromCharCode(10);
      // El widget puede ocultar los backticks y ChatGPT puede anteponer la
      // etiqueta visual "JSON". Reconstruir ANTES de validar, incluso cuando
      // el contenido está truncado o usa el alias arguments: sólo el validador
      // real de Vigilia decide si la solicitud es ejecutable.
      const normalizedCode = String(code || '').trim().replace(/^json\\s*(?=[\\[{])/i, '');
      let fencedBlocks = globalThis.__vigiliaValidar?.extraerBloquesJson?.(texto) || [];
      // "Worked for…" es hermano de answerScope: un <pre> con la tool ahí
      // adentro no lo veía nadie. Se escanea todo scope (incluye ese
      // hermano) pero se excluyen los <pre> que caen dentro de "Thought
      // for…" -- ésos siguen sin ser candidatos ejecutables.
      const thinkingHosts = p.id === 'chatgpt' ? (p.observe?.getThinkingHosts?.(scope) || []) : [];
      const preScanRoot = p.id === 'chatgpt' ? scope : (answerScope || scope);
      // ChatGPT no rinde cercos en innerText y readConfiguredCodeBlock sólo trae
      // el ULTIMO bloque. Si el modelo emitió varias tools (un bloque cada una,
      // con prosa entre medio) sólo se ejecutaba la última. Se re-cercan TODOS
      // los bloques del turno que parezcan una solicitud y no estén ya cercados,
      // en orden de documento -- así "extraerFuenteEjecutable" sigue quedándose
      // con la ÚLTIMA (tool normal o la que reveló "Worked for", lo que haya
      // aparecido después).
      try {
        const yaFenced = new Set(fencedBlocks.map(compact));
        const extra = [];
        for (const pre of Array.from(preScanRoot?.querySelectorAll?.('pre') || [])) {
          // En los demás proveedores se conserva la barrera visual. ChatGPT
          // ya quedó aislado arriba al mensaje final del asistente, de modo que
          // sus bloques son válidos aunque el pane completo esté parqueado.
          if (p.id !== 'chatgpt' && !(pre.getClientRects?.().length > 0)) continue;
          if (p.id === 'chatgpt' && thinkingHosts.some(host => host?.contains?.(pre))) continue;
          const nodo = pre.querySelector('code') || pre;
          const raw = String(nodo.textContent || '').trim().replace(/^json\\s*(?=[\\[{])/i, '');
          if (!raw || !/^[\\[{]/.test(raw) || yaFenced.has(compact(raw))) continue;
          yaFenced.add(compact(raw));
          extra.push(FENCE + 'json' + NL + raw + NL + FENCE);
        }
        if (extra.length) {
          texto = (texto ? texto + NL + NL : '') + extra.join(NL + NL);
          fencedBlocks = globalThis.__vigiliaValidar?.extraerBloquesJson?.(texto) || fencedBlocks;
        }
      } catch (_) {}
      const codeAlreadyFenced = normalizedCode && fencedBlocks.some(block =>
        compact(block) === compact(normalizedCode));
      if (normalizedCode && !codeAlreadyFenced) {
        texto = (texto ? texto + NL + NL : '') + FENCE + 'json' + NL + normalizedCode + NL + FENCE;
      }
      const hallazgo = validar(texto);
      let complete = false;
      try { complete = Boolean(turno && p.observe?.isComplete?.(turno)); } catch (_) {}
      return JSON.stringify({
        ok: true,
        provider: p.id,
        href: location.href,
        conversation: location.pathname,
        generating: !!driver.estaGenerando?.(),
        complete,
        maximoInline: Number(driver.maximoInline) || 0,
        turnId: turno ? (driver.idTurno?.(turno) || '') : '',
        turnIds,
        turnCount: turnos.length,
        text: texto,
        code,
        hallazgo,
      });
    })()`,

    // Detecta si hay una entrega multipart pendiente y cuál es la siguiente parte.
    // Busca en los turnos del USUARIO las marcas [AURORA MULTIPART · X/N]; si el
    // último turno del asistente es "waiting", devuelve pending:true y nextIndex.
    multipart_status: () => `(() => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      const driver = globalThis.__vigiliaContrato?.driverDe?.(location);
      if (!p || !driver) return JSON.stringify({ ok: false, error: 'relay/vigilia no disponible' });
      const users = Array.from(p.observe?.getUserTurns?.() || []);
      const assistants = Array.from(driver.turnosDelModelo?.() || []);
      const readUser = node => { try { return String(p.observe.readUser?.(node) || node?.innerText || node?.textContent || ''); } catch (_) { return String(node?.innerText || node?.textContent || ''); } };
      const readAssistant = node => { try { return String(driver.leerTurno?.(node) || p.observe.readAssistant?.(node) || ''); } catch (_) { return String(node?.innerText || node?.textContent || ''); } };
      const lastUser = users.at(-1) || null;
      const lastAssistant = assistants.at(-1) || null;
      const userText = lastUser ? readUser(lastUser) : '';
      const assistantText = lastAssistant ? readAssistant(lastAssistant).trim().toLowerCase() : '';
      const prefix = '[AURORA MULTIPART · ';
      const idx = userText.indexOf(prefix);
      let latest = null;
      if (idx >= 0) {
        const after = userText.slice(idx + prefix.length);
        const slashIdx = after.indexOf('/');
        const closeIdx = after.indexOf(']');
        if (slashIdx > 0 && closeIdx > slashIdx) {
          const parte = Number(after.slice(0, slashIdx));
          const total = Number(after.slice(slashIdx + 1, closeIdx));
          if (Number.isFinite(parte) && Number.isFinite(total)) latest = { parte, total };
        }
      }
      const pending = Boolean(latest && latest.parte < latest.total && assistantText.endsWith('waiting'));
      return JSON.stringify({
        ok: true,
        pending,
        latest,
        nextIndex: pending ? latest.parte + 1 : null,
        assistantText,
        userTextTail: String(userText || '').slice(-200),
        turnCount: assistants.length,
        userCount: users.length,
        maximoInline: Number(driver.maximoInline) || 0,
      });
    })()`,

    // Recupera el texto completo de una parte multipart previa desde el historial
    // del chat. Útil cuando el service worker fue recargado y se perdió el estado
    // en memoria, pero la conversación todavía conserva los mensajes de Aurora.
    multipart_part_text: payload => `(() => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      const users = Array.from(p?.observe?.getUserTurns?.() || []);
      const readUser = node => { try { return String(p.observe.readUser?.(node) || node?.innerText || node?.textContent || ''); } catch (_) { return String(node?.innerText || node?.textContent || ''); } };
      const want = ${JSON.stringify(payload || {})};
      const marker = '[AURORA MULTIPART · ' + want.parte + '/' + want.total + ']';
      for (let i = users.length - 1; i >= 0; i -= 1) {
        const txt = readUser(users[i]);
        const idx = txt.indexOf(marker);
        if (idx >= 0) {
          let after = txt.slice(idx + marker.length);
          // Quitar el pie si está presente (no está en la parte final).
          const tailMarker = '[Aurora: more parts remain. Do not analyze or use tools yet. Reply only: waiting]';
          const tailIdx = after.indexOf(tailMarker);
          const content = tailIdx >= 0 ? after.slice(0, tailIdx).replace(/^\\s*\\n?/, '') : after;
          return JSON.stringify({ ok: true, marker, text: txt, content, length: content.length });
        }
      }
      return JSON.stringify({ ok: false, marker, error: 'no se encontró la parte multipart en la conversación' });
    })()`,

    // Busca hacia atrás la última tool VÁLIDA emitida por el LLM, omitiendo
    // turnos que sólo contienen "waiting" o partes de multipart. Es el mismo
    // criterio que usaba el lector DOM, pero ejecutado por CDP en el frame
    // del proveedor: funciona aunque la pestaña esté en segundo plano.
    search_tool_last: () => `(async () => {
      const driver = globalThis.__vigiliaContrato?.driverDe?.(location);
      const validar = globalThis.__vigiliaValidar?.validar;
      const provider = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!driver || typeof validar !== 'function' || !provider) {
        return JSON.stringify({ ok: false, error: 'Vigilia/relay no disponible' });
      }
      // Reprocesar nunca debe caer en la tool de un turno viejo porque el último
      // aún no terminó (Claude Code rellena sus bloques cuando se para el Spark,
      // segundos después de quitar Stop): esperar a que el último esté listo.
      const listo = () => {
        try {
          if (driver.estaGenerando?.()) return false;
          if (provider.id !== 'claude-code') return true;
          const ultimo = Array.from(driver.turnosDelModelo?.() || []).at(-1);
          return !ultimo || provider.observe?.isComplete?.(ultimo) !== false;
        } catch (_) { return true; }
      };
      // 80 × 250 ms = 20 s: cabe (con el recorrido de turnos) en EVAL_TIMEOUT_MS de 30 s.
      for (let intento = 0; !listo() && intento < 80; intento += 1) {
        await new Promise(resolve => setTimeout(resolve, 250));
      }
      if (!listo()) {
        return JSON.stringify({ ok: false, error: 'El último turno del modelo aún se está escribiendo; reprocesa cuando termine' });
      }
      const turnos = Array.from(driver.turnosDelModelo?.() || []);
      const compact = value => String(value || '').replace(/\\s+/g, '');
      for (let i = turnos.length - 1; i >= 0; i -= 1) {
        const turno = turnos[i];
        const scope = provider.id === 'chatgpt'
          ? (turno?.closest?.('section[data-testid^="conversation-turn-"]') || turno)
          : turno;
        const answerScope = provider.id === 'chatgpt'
          ? (turno?.matches?.('[data-message-author-role="assistant"], [data-testid="conversation-turn-assistant"]')
            ? turno
            : scope?.querySelector?.('[data-message-author-role="assistant"], [data-testid="conversation-turn-assistant"]'))
          : scope;
        if (provider.id === 'chatgpt') {
          try {
            if (provider.observe?.expandNativeToolSummary?.(scope)) {
              await new Promise(resolve => setTimeout(resolve, 80));
            }
          } catch (_) {}
        }
        let texto = provider.id === 'chatgpt'
          ? String(scope?.innerText || '')
          : String(driver.leerTurno?.(scope) || provider.observe?.readAssistant?.(scope) || '');
        // ChatGPT puede borrar el turno entero al asentarse (tool escrita
        // dentro de un "pensamiento falso" que el modelo nunca debió ocultar).
        // scope.innerText da vacío porque el nodo ya no tiene nada -- sólo
        // readAssistant sabe del rescate en vivo capturado mientras streameaba.
        if (provider.id === 'chatgpt' && !texto.trim()) {
          try { texto = String(provider.observe?.readAssistant?.(turno) || ''); } catch (_) {}
        }
        let code = '';
        // El tipo de bloque pertenece al relay, no al deliver. Cada provider
        // declara adapter.codeBlock y el lector común interpreta ese contrato.
        // CDP queda completamente agnóstico de Monaco/CodeMirror/selectores.
        try {
          code = String(globalThis.__auroraRelayV2?.utils?.readConfiguredCodeBlock?.(
            answerScope || scope, provider.codeBlock,
          ) || '').trim();
        } catch (_) {}
        // Igual que 06_reprocesar.py: reconstruir el bloque explícito que el
        // widget visual ocultó y sólo después validar. No prevalidarlo aquí:
        // una tool rota reciente debe bloquear, y el alias arguments se acepta.
        const NL2 = String.fromCharCode(10);
        const FENCE2 = String.fromCharCode(96, 96, 96);
        const normalizedCode = String(code || '').trim().replace(/^json\\s*(?=[\\[{])/i, '');
        let fencedBlocks = globalThis.__vigiliaValidar?.extraerBloquesJson?.(texto) || [];
        // ChatGPT: refencar TODOS los bloques del turno, no sólo el último
        // (varias tools con prosa entre medio → antes corría sólo una).
        // Igual que en tool_snapshot: "Worked for…" es hermano de answerScope,
        // así que se escanea todo scope excluyendo los <pre> que caigan
        // dentro de "Thought for…". El orden de documento decide cuál queda
        // último y gana en extraerFuenteEjecutable.
        const thinkingHosts = provider.id === 'chatgpt' ? (provider.observe?.getThinkingHosts?.(scope) || []) : [];
        const preScanRoot = provider.id === 'chatgpt' ? scope : (answerScope || scope);
        try {
          const yaFenced = new Set(fencedBlocks.map(compact));
          const extra = [];
          for (const pre of Array.from(preScanRoot?.querySelectorAll?.('pre') || [])) {
            if (provider.id === 'chatgpt' && thinkingHosts.some(host => host?.contains?.(pre))) continue;
            const nodo = pre.querySelector('code') || pre;
            const raw = String(nodo.textContent || '').trim().replace(/^json\\s*(?=[\\[{])/i, '');
            if (!raw || !/^[\\[{]/.test(raw) || yaFenced.has(compact(raw))) continue;
            yaFenced.add(compact(raw));
            extra.push(FENCE2 + 'json' + NL2 + raw + NL2 + FENCE2);
          }
          if (extra.length) {
            texto = (texto ? texto + NL2 + NL2 : '') + extra.join(NL2 + NL2);
            fencedBlocks = globalThis.__vigiliaValidar?.extraerBloquesJson?.(texto) || fencedBlocks;
          }
        } catch (_) {}
        const codeAlreadyFenced = normalizedCode && fencedBlocks.some(block =>
          compact(block) === compact(normalizedCode));
        if (normalizedCode && !codeAlreadyFenced) {
          texto = (texto ? texto + NL2 + NL2 : '') + FENCE2 + 'json' + NL2 + normalizedCode + NL2 + FENCE2;
        }
        let hallazgo = validar(texto);
        // Reprocesar es una acción manual y explícita. Si el ÚNICO motivo del
        // rechazo es que el modelo envolvió un bloque de tool válido en prosa
        // tipo "no puedo ejecutarlo, pégalo en Aurora" (tool_json_quoted, común
        // en DeepSeek), el clic del usuario ES la orden de ejecutarlo. Se
        // revalida el bloque aislado; el guard sigue intacto para la detección
        // automática, que nunca pasa por search_tool_last.
        if (!hallazgo?.ok && hallazgo?.code === 'tool_json_quoted') {
          const masked = globalThis.__vigiliaValidar?.enmascararThinking?.(texto) || texto;
          const fuente = globalThis.__vigiliaValidar?.extraerFuenteEjecutable?.(masked) || '';
          if (fuente) {
            const fence = String.fromCharCode(96, 96, 96);
            const aislado = validar(fence + 'json' + String.fromCharCode(10) + fuente
              + String.fromCharCode(10) + fence);
            if (aislado?.ok) hallazgo = { ...aislado, quotedOverride: true };
          }
        }
        if (hallazgo?.ok) {
          return JSON.stringify({
            ok: true,
            provider: provider.id,
            href: location.href,
            conversation: location.pathname,
            turnId: driver.idTurno?.(turno) || '',
            turnIndex: i,
            turnCount: turnos.length,
            maximoInline: Number(driver.maximoInline) || 0,
            text: texto,
            code,
            hallazgo,
          });
        }
        if (i === turnos.length - 1 && hallazgo?.error) {
          return JSON.stringify({
            ok: false,
            error: hallazgo.error,
            code: hallazgo.code || 'invalid_tool_json',
            blockedByLatestTurn: true,
            turnId: driver.idTurno?.(turno) || '',
            turnIndex: i,
            turnCount: turnos.length,
            text: texto,
            code,
            hallazgo,
          });
        }
      }
      return JSON.stringify({ ok: false, error: 'no tool found in recent turns' });
    })()`,

    // Sólo despierta el frame (el trabajo real lo hace deliver antes de
    // evaluar); devuelve si el sitio ya se considera visible y enfocado.
    despertar: () => `(() => JSON.stringify({
      ok: true,
      visible: document.visibilityState,
      foco: document.hasFocus(),
    }))()`,

    // Respaldo agnóstico del proveedor: el texto visible de la conversación,
    // sin pasar por los selectores del adaptador. Cuando un sitio renombra sus
    // clases (DeepSeek pasó a clases hasheadas: sus selectores devuelven 0) o
    // el adaptador devuelve un turno viejo (ChatGPT), esto sigue viendo lo que
    // el usuario ve. Aurora compara contra un baseline y se queda con lo nuevo.
    read_raw: () => `(() => {
      const region = document.querySelector('main')
        || document.querySelector('[role="main"]')
        || document.body;
      const texto = String(region?.innerText || '');
      return JSON.stringify({ ok: true, texto, largo: texto.length });
    })()`,

    // Espejo semántico de una pestaña AI. No clona ni reubica el sitio: lee
    // los turnos mediante el mismo adapter del relay y devuelve una vista
    // compacta para GridSessions. El trabajo continúa en la pestaña real.
    conversation: () => `(() => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      if (!p) return JSON.stringify({ ok: false, error: 'sin proveedor' });
      const observe = p.observe || {};
      const users = Array.from(observe.getUserTurns?.() || []);
      const assistants = Array.from(observe.getAssistantTurns?.() || []);
      // El relay recién inyectado ofrece __auroraRelayInternalDelivery, pero
      // el espejo CDP también debe reconocer la cápsula en pestañas que aún
      // conservan un relay-core anterior a una recarga de extensión.
      const signature = value => {
        const clean = String(value || '').replace(/\\r\\n?/g, '\\n').trim();
        let hash = 5381;
        for (let i = 0; i < clean.length; i++) hash = ((hash << 5) + hash) ^ clean.charCodeAt(i);
        return (hash >>> 0).toString(36) + ':' + clean.length;
      };
      const internalSignatures = new Set((() => {
        try {
          const now = Date.now();
          return (JSON.parse(sessionStorage.getItem('aurora_internal_deliveries_v1') || '[]') || [])
            .filter(entry => entry?.firma && now - Number(entry.ts || 0) < 30 * 60 * 1000)
            .map(entry => String(entry.firma));
        } catch (_) { return []; }
      })());
      const read = (node, role) => {
        try {
          const value = role === 'assistant'
            ? observe.readAssistant?.(node)
            : observe.readUser?.(node);
          if (value != null && String(value).trim()) return String(value).trim();
        } catch (_) {}
        return String(node?.innerText || node?.textContent || '').trim();
      };
      const items = [
        ...users.map((node, index) => ({ node, role: 'user', index })),
        ...assistants.map((node, index) => ({ node, role: 'assistant', index })),
      ].filter(item => item.node?.isConnected);
      items.sort((a, b) => {
        if (a.node === b.node) return 0;
        const relation = a.node.compareDocumentPosition?.(b.node) || 0;
        return relation & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
      const esInterno = text => {
        const t = String(text || '').trimStart();
        return t.indexOf('[AURORA CONTEXT CAPSULE') === 0
          || t.indexOf('[AURORA CONTEXT CHECKPOINT') === 0
          || t.indexOf('[Aurora multipart:') === 0
          || t.indexOf('Tool "') === 0;
      };
      const messages = items.map((item, index) => ({
        id: item.node.getAttribute?.('data-message-id')
          || item.node.getAttribute?.('data-testid')
          || item.node.id || (item.role + ':' + item.index + ':' + index),
        turnId: String(observe.getTurnId?.(item.node) || item.node.getAttribute?.('data-message-id') || ''),
        role: item.role,
        content: read(item.node, item.role),
      })).filter(item => item.content && !(item.role === 'user'
        && (esInterno(item.content) || internalSignatures.has(signature(item.content)))))
        .slice(-60);
      return JSON.stringify({
        ok: true,
        provider: p.id,
        url: location.href,
        title: document.title,
        generating: !!observe.isGenerating?.(),
        composer: !!observe.getInput?.(),
        messages,
      });
    })()`,

    // Texto que hay AHORA en el composer del proveedor. Sirve para confirmar
    // que el envío entró: si tras apretar enviar el composer quedó vacío, el
    // mensaje salió; si sigue con texto, el submit no prendió.
    composer: () => `(() => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      const inp = p?.observe?.getInput?.();
      if (!inp) return JSON.stringify({ ok: false, error: 'sin composer' });
      const texto = String(inp.value ?? inp.innerText ?? '').trim();
      return JSON.stringify({ ok: true, texto, largo: texto.length });
    })()`,

        estado: () => `(() => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      return JSON.stringify({
        ok: true, host: location.hostname, provider: p?.id || null,
        composer: !!p?.observe?.getInput?.(),
        generando: !!p?.observe?.isGenerating?.(),
        foco: document.hasFocus(),
      });
    })()`,

    // Health snapshot for stale provider UI. This is a CDP read, not a DOM
    // observer: it samples the rendered provider state only when the watcher
    // asks for it. A cooldown notice alone is not enough; recovery requires the
    // provider to be ChatGPT, not generating, and to expose no usable send
    // control. Authentication cookies and conversation data are untouched.
    provider_health: () => `(() => {
      const p = globalThis.__auroraRelayV2?.findProvider?.(location);
      const input = p?.observe?.getInput?.();
      const send = p?.observe?.getSendControl?.();
      const text = String(document.body?.innerText || '');
      const cooldown = /We're doing a quick check to keep ChatGPT reliable/i.test(text)
        && /Try again tomorrow/i.test(text);
      const generating = !!p?.observe?.isGenerating?.();
      const sendControl = !!(send && send.isConnected && !send.disabled);
      return JSON.stringify({
        ok: true,
        provider: p?.id || null,
        href: location.href,
        cooldownNotice: cooldown,
        composer: !!input,
        sendControl,
        generating,
        staleCandidate: p?.id === 'chatgpt' && cooldown && !sendControl && !generating,
      });
    })()`,

  });

  function indicatorColor(payload = {}) {
    const raw = String(payload?.theme?.accent || '').trim();
    const hex = /^#[0-9a-f]{6}$/i.test(raw) ? raw : '#a78bfa';
    return {
      hex,
      r: Number.parseInt(hex.slice(1, 3), 16),
      g: Number.parseInt(hex.slice(3, 5), 16),
      b: Number.parseInt(hex.slice(5, 7), 16),
    };
  }

  const INDICATOR_FRAME_ID = 'aurora-debug-frame';

  // Marco de "Aurora está en esta pestaña": un solo <div> fixed inset:0
  // pointer-events none con un BORDE liso. Sin animación, sin glow, sin
  // gradiente, sin blur — cero costo de compositor (rediseño pendiente). Se
  // pega a los 4 bordes por sí solo: inmune a zoom y scroll, no mide viewport.
  // CSSOM inline (no <style>) -> el CSP style-src del sitio no aplica.
  // aria-hidden -> el lector de Vigilia y domToMarkdown lo saltan.
  function indicatorFrameExpression({ r, g, b, kind }) {
    const width = kind === 'watch' ? 4 : 6;
    return `(() => {
      const ID = ${JSON.stringify(INDICATOR_FRAME_ID)};
      const COL = 'rgb(${r},${g},${b})';
      let el = document.getElementById(ID);
      if (!el) {
        el = document.createElement('div');
        el.id = ID;
        el.setAttribute('aria-hidden', 'true');
        (document.body || document.documentElement).appendChild(el);
      }
      el.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:none;'
        + 'margin:0;box-sizing:border-box;background:transparent;'
        + 'border:${width}px solid ' + COL + ';border-radius:12px;';
      el.dataset.kind = ${JSON.stringify(kind)};
      clearTimeout(el.__auroraTimer);
      el.__auroraTimer = setTimeout(() => el.remove(), 20 * 60 * 1000);
      return true;
    })()`;
  }

  async function paintIndicatorOverlay(source, payload = {}, kind = 'watch') {
    const { r, g, b, hex } = indicatorColor(payload);
    try {
      const result = await evaluarConTimeout(
        source,
        { expression: indicatorFrameExpression({ r, g, b, kind }), returnByValue: true },
        EVAL_TIMEOUT_MS,
      );
      if (result?.exceptionDetails) {
        const detail = result.exceptionDetails;
        return { ok: false, error: detail.exception?.description || detail.text || 'indicator_frame_exception' };
      }
      return { ok: true, present: true, via: 'dom_frame', kind, accent: hex };
    } catch (error) {
      return { ok: false, error: error?.message || String(error) };
    }
  }

  async function setIndicatorOverlay(target, kind, payload = null) {
    const key = claveSource(target.source);
    const state = indicatorOverlays.get(key) || { watch: null, debug: null };
    state[kind] = payload;
    if (state.watch || state.debug) {
      indicatorOverlays.set(key, state);
      const timer = leases.get(key);
      if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
      leases.delete(key);
    } else {
      indicatorOverlays.delete(key);
      renovarLease(target.source);
    }

    const activeKind = state.debug ? 'debug' : state.watch ? 'watch' : null;
    const activePayload = activeKind ? state[activeKind] : null;
    if (!activeKind) {
      try {
        await evaluarConTimeout(target.source, {
          expression: `(() => { const e = document.getElementById(${JSON.stringify(INDICATOR_FRAME_ID)}); if (e) e.remove(); return true; })()`,
          returnByValue: true,
        }, EVAL_TIMEOUT_MS);
        return { ok: true, present: false, via: 'dom_frame' };
      } catch (error) {
        return { ok: false, error: error?.message || String(error) };
      }
    }
    return paintIndicatorOverlay(target.source, activePayload, activeKind);
  }

  // Ops que ESCRIBEN en el proveedor. Antes de cada una hay que asegurarse de
  // que el frame está despierto: puede haberse vuelto a congelar desde el
  // último attach, y entonces el sitio nunca procesa el texto ni el click.
  // Las lecturas NO despiertan. En particular tool_snapshot corre en el watcher
  // de Vigilia cada ~300-650 ms mientras el modelo genera: tratarlo como wake
  // disparaba Page/Emulation.* varias veces por segundo y podía saturar Chrome
  // completo mientras Aurora mostraba el estado de depuración/procesando.
    const OPS_ESCRITURA = new Set(['text', 'submit', 'stop', 'attach', 'regenerate', 'edit_turn', 'answer_now', 'new_conversation']);

  const OPS_DESPERTAR = new Set(['despertar']);

  async function deliver({
    urlFragment, op, payload, targetUrl = '', tabId = null, targetId = null, paneId = '', surfaceInstanceId = '',
  } = {}) {
    const esCapturaVisual = op === 'screenshot';
    const esInteraccionEspejo = op === 'mirror_input';
    const esIndicador = ['debug_indicator', 'debug_indicator_clear', 'debug_watch_indicator', 'debug_watch_indicator_clear'].includes(op);
    const build = OPS[op];
    if (!build && !esCapturaVisual && !esInteraccionEspejo && !esIndicador) return { ok: false, error: `op desconocida: ${op}` };
    const locator = {
      tabId: Number.isInteger(tabId) ? tabId : null,
      targetId: targetId ? String(targetId) : null,
      paneId: String(paneId || ''),
      surfaceInstanceId: String(surfaceInstanceId || ''),
    };

    if (esIndicador) {
      const target = await targetPara(urlFragment, targetUrl, locator);
      if (!target.ok) return target;
      const attach = await asegurarAttach(target.source);
      if (!attach.ok) return attach;
      const kind = op.startsWith('debug_watch_') ? 'watch' : 'debug';
      const clear = op.endsWith('_clear');
      return setIndicatorOverlay(target, kind, clear ? null : (payload || {}));
    }

    if (esInteraccionEspejo) {
      // Interacción humana sobre una tab real ya descubierta. Esta ruta sólo
      // acepta tabId explícito: nunca busca por host ni puede caer sobre un
      // iframe Cloud distinto. La autenticación sigue viviendo exclusivamente
      // en la pestaña real del usuario; Aurora sólo reenvía input CDP.
      if (!Number.isInteger(locator.tabId)) return { ok: false, error: 'mirror_input requiere tabId exacto' };
      const target = await targetPara(urlFragment, targetUrl, locator);
      if (!target.ok) return target;
      const attach = await asegurarAttach(target.source);
      if (!attach.ok) return attach;
      try {
        await despertar(target.source);
        const kind = String(payload?.kind || '');
        if (kind === 'text') {
          const text = String(payload?.text || '');
          if (text) await chrome.debugger.sendCommand(target.source, 'Input.insertText', { text });
          return { ok: true, kind, tabId: target.tabId };
        }
        if (kind === 'key') {
          const key = String(payload?.key || '');
          if (!key) return { ok: false, error: 'mirror_input key vacío' };
          const code = String(payload?.code || key);
          const modifiers = Number(payload?.modifiers) || 0;
          const base = { key, code, modifiers };
          await chrome.debugger.sendCommand(target.source, 'Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
          if (key === 'Enter') await chrome.debugger.sendCommand(target.source, 'Input.dispatchKeyEvent', { type: 'char', text: '\r', ...base });
          await chrome.debugger.sendCommand(target.source, 'Input.dispatchKeyEvent', { type: 'keyUp', ...base });
          return { ok: true, kind, key, tabId: target.tabId };
        }
        const nx = Math.max(0, Math.min(1, Number(payload?.nx) || 0));
        const ny = Math.max(0, Math.min(1, Number(payload?.ny) || 0));
        const metrics = await chrome.debugger.sendCommand(target.source, 'Page.getLayoutMetrics').catch(() => null);
        const vv = metrics?.visualViewport || metrics?.layoutViewport || {};
        const width = Math.max(1, Number(vv.clientWidth || vv.clientWidth === 0 ? vv.clientWidth : vv.width) || 1);
        const height = Math.max(1, Number(vv.clientHeight || vv.clientHeight === 0 ? vv.clientHeight : vv.height) || 1);
        const x = nx * width, y = ny * height;
        if (kind === 'wheel') {
          await chrome.debugger.sendCommand(target.source, 'Input.dispatchMouseEvent', {
            type: 'mouseWheel', x, y,
            deltaX: Number(payload?.deltaX) || 0,
            deltaY: Number(payload?.deltaY) || 0,
          });
          return { ok: true, kind, x, y, tabId: target.tabId };
        }
        await chrome.debugger.sendCommand(target.source, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await chrome.debugger.sendCommand(target.source, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
        await chrome.debugger.sendCommand(target.source, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
        return { ok: true, kind: 'click', x, y, tabId: target.tabId };
      } catch (error) {
        return { ok: false, error: error?.message || String(error) };
      }
    }

    if (esCapturaVisual) {
      const target = await targetPara(urlFragment, targetUrl, locator);
      if (!target.ok) return target;
      const attach = await asegurarAttach(target.source);
      if (!attach.ok) return attach;
      try {
        await despertar(target.source);
        await chrome.debugger.sendCommand(target.source, 'Page.enable').catch(() => {});
        const quality = Math.max(25, Math.min(80, Number(payload?.quality || 48)));
        const shot = await chrome.debugger.sendCommand(target.source, 'Page.captureScreenshot', {
          format: 'jpeg', quality, fromSurface: true, captureBeyondViewport: false,
        });
        if (!shot?.data) return { ok: false, error: 'captura visual vacía' };
        return {
          ok: true,
          dataUrl: `data:image/jpeg;base64,${shot.data}`,
          capturedAt: Date.now(),
          tabId: target.tabId,
          targetId: target.targetId,
        };
      } catch (error) {
        return { ok: false, error: error?.message || String(error) };
      }
    }
    if (OPS_ESCRITURA.has(op) || OPS_DESPERTAR.has(op)) {
      const target = await targetPara(urlFragment, targetUrl, locator);
      if (target.ok) {
        const attach = await asegurarAttach(target.source);
        if (attach.ok) await despertar(target.source);
      }
      if (!target.ok && op === 'despertar') return target;
    }

    // Escritura autoritativa sin foco. CDP sólo ejecuta la API semántica del
    // adapter dentro del target y verifica el resultado; no sintetiza teclado,
    // Selection ni Input.insertText. Cada proveedor muta su modelo real.
    if (op === 'text') {
      const target = await targetPara(urlFragment, targetUrl, locator);
      if (!target.ok) return target;
      globalThis.__auroraDebugLog?.('op_text_start', { targetId: target.targetId, tabId: target.tabId });
      const attach = await asegurarAttach(target.source);
      if (!attach.ok) return attach;
      const esperado = String(payload ?? '');
      try {
        await despertar(target.source);
        const editorView = await asegurarChatgptEditorView(target);
        // El probe de __pmView puede fallar (needsManualReload: ChatGPT abrió
        // antes de instalar el interceptor, o el breakpoint no capturó el
        // EditorView). Antes eso abortaba la entrega entera — el HUD quedaba
        // colgado. Ahora el adapter de ChatGPT tiene fallback paste/execCommand
        // que NO requiere __pmView (captura y restaura el foco), así que la
        // entrega puede seguir sin el probe. Sólo se registra para diagnóstico.
        if (!editorView.ok) {
          globalThis.__auroraDebugLog?.('op_text_sin_editor_view', { error: editorView?.error || null });
        }
        const estado = await evaluarValor(target.source, `(async () => {
          const p = globalThis.__auroraRelayV2?.findProvider?.(location);
          const input = p?.observe?.getInput?.();
          if (!p || !input || typeof p.act?.insertText !== 'function') {
            return { ok:false, error:'proveedor sin insertText semántico' };
          }
          const esperado = ${JSON.stringify(esperado)};
          const profundo = () => {
            let node = document.activeElement;
            while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
            return node;
          };
          const focoAntes = profundo();
          const documentoTeniaFoco = document.hasFocus();
          window.__auroraPreserveFocus = (Number(window.__auroraPreserveFocus) || 0) + 1;
          let inserted = false;
          try { inserted = Boolean(await Promise.resolve(p.act.insertText(input, esperado))); }
          catch (error) { return { ok:false, error:error?.message || String(error) }; }
          finally { window.__auroraPreserveFocus = Math.max(0, (Number(window.__auroraPreserveFocus) || 1) - 1); }
          const focoDespues = profundo();
          let focoRestaurado = focoDespues === focoAntes;
          if (!focoRestaurado) {
            if (documentoTeniaFoco && focoAntes?.isConnected && typeof focoAntes.focus === 'function') {
              try { focoAntes.focus({ preventScroll:true }); } catch (_) { try { focoAntes.focus(); } catch (_) {} }
            } else {
              try { focoDespues?.blur?.(); } catch (_) {}
            }
            focoRestaurado = profundo() === focoAntes || !documentoTeniaFoco;
          }
          // La restauración de arriba es sincrónica, justo después de
          // insertText. Algunos proveedores (ChatGPT/React entre ellos)
          // reaccionan a la mutación del DOM en un tick posterior y vuelven a
          // robar el foco DESPUÉS de que ya restauramos -- eso no lo agarra
          // nada síncrono. Un segundo chequeo demorado, desacoplado del
          // resultado (no bloquea el return), atrapa esa reasignación tardía.
          if (documentoTeniaFoco && focoAntes?.isConnected && typeof focoAntes.focus === 'function') {
            setTimeout(() => {
              if (profundo() !== focoAntes) {
                try { focoAntes.focus({ preventScroll:true }); } catch (_) { try { focoAntes.focus(); } catch (_) {} }
              }
            }, 80);
          }
          const text = String(p.observe?.readInputText?.(input)
            ?? input.value ?? input.innerText ?? input.textContent ?? '');
          const firma = value => String(value || '').replace(/[\\s\\uFE0E\\uFE0F]+/g, '');
          const persistio = firma(text) === firma(esperado)
            || (firma(esperado) && firma(text).includes(firma(esperado)));
          return {
            ok: inserted && persistio, inserted, persistio, text,
            provider:p.id, focoMovido:focoDespues !== focoAntes, focoRestaurado,
          };
        })()`);
        // Fallback CDP: el adapter semántico insertó en el DOM pero ProseMirror
        // no lo registró en su modelo interno (persistio=false). El paste/exec
        // escribe el nodo pero ProseMirror lee su doc, no el DOM. Input.insertText
        // de CDP pasa por el pipeline de entrada real del navegador, que
        // ProseMirror sí procesa como transacción. Se limpia primero para no
        // duplicar lo que el adapter haya dejado.
        if (!estado?.ok && estado?.inserted === true && !estado?.persistio) {
          try {
            await evaluarValor(target.source, `(() => {
              const p = globalThis.__auroraRelayV2?.findProvider?.(location);
              const input = p?.observe?.getInput?.();
              if (!input) return false;
              input.focus();
              try { document.execCommand('selectAll', false, null); document.execCommand('delete', false, null); } catch (_) {}
              return true;
            })()`).catch(() => null);
            await chrome.debugger.sendCommand(target.source, 'Input.insertText', { text: esperado });
            const verif = await evaluarValor(target.source, `(() => {
              const p = globalThis.__auroraRelayV2?.findProvider?.(location);
              const input = p?.observe?.getInput?.();
              const text = String(p?.observe?.readInputText?.(input) ?? input?.innerText ?? input?.textContent ?? '');
              const firma = v => String(v || '').replace(/[\\s\\uFE0E\\uFE0F]+/g, '');
              return firma(text) === firma(${JSON.stringify(esperado)}) || (firma(${JSON.stringify(esperado)}) && firma(text).includes(firma(${JSON.stringify(esperado)})));
            })()`).catch(() => false);
            if (verif === true) {
              return { ok: true, via: 'cdp_input_insert_text', largo: esperado.length, foco: false, focoRestaurado: true };
            }
          } catch (_) {}
        }
        return {
          ok: estado?.ok === true,
          via: estado?.provider === 'chatgpt' ? 'prosemirror_dispatch'
            : estado?.provider === 'gemini' ? 'quill_model' : 'native_value_setter',
          foco: estado?.focoMovido === true,
          focoRestaurado: estado?.focoRestaurado !== false,
          largo: String(estado.text || '').length,
          error: estado?.ok ? undefined
            : (estado?.error || (estado?.inserted === false
              ? 'el adapter rechazó insertText sin foco'
              : 'el texto no persistió en el modelo del composer')),
        };
      } catch (error) {
        return { ok:false, error:error?.message || String(error) };
      }
    }

    // Submit semántico dentro del proveedor: HTMLElement.click()/handler del
    // editor, nunca un mouse/teclado real de CDP. Se conserva el foco profundo
    // anterior y se restaura si el propio sitio intenta reclamarlo al enviar.
    if (op === 'submit') {
      const target = await targetPara(urlFragment, targetUrl, locator);
      if (!target.ok) return target;
      globalThis.__auroraDebugLog?.('op_submit_start', { targetId: target.targetId, tabId: target.tabId });
      const attach = await asegurarAttach(target.source);
      if (!attach.ok) return attach;
      try {
        await despertar(target.source);
        const inspeccionar = () => evaluarValor(target.source, `(() => {
          const p = globalThis.__auroraRelayV2?.findProvider?.(location);
          const input = p?.observe?.getInput?.();
          if (!p || !input) return { ok:false, error:'sin composer' };
          return {
            ok:true,
            retained:String(p.observe?.readInputText?.(input)
              ?? input.value ?? input.innerText ?? input.textContent ?? '').trim(),
            generating:Boolean(p.observe?.isGenerating?.()),
          };
        })()`);
        const consumido = estado => Boolean(estado && estado.ok !== false
          && (estado.generating || !String(estado.retained || '').trim()));

        let estado = await inspeccionar();
        if (!estado?.ok) return { ok:false, error:estado?.error || 'cdp_submit_probe_failed' };
        if (consumido(estado)) return { ok:true, via:'cdp_already_consumed' };

        const activacion = await evaluarValor(target.source, `(async () => {
          const p = globalThis.__auroraRelayV2?.findProvider?.(location);
          const input = p?.observe?.getInput?.();
          if (!p || !input || typeof p.act?.submit !== 'function') {
            return { ok:false, error:'proveedor sin submit semántico' };
          }
          const profundo = () => {
            let node = document.activeElement;
            while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
            return node;
          };
          const focoAntes = profundo();
          const documentoTeniaFoco = document.hasFocus();
          window.__auroraPreserveFocus = (Number(window.__auroraPreserveFocus) || 0) + 1;
          let activated = false;
          try { activated = Boolean(await Promise.resolve(p.act.submit(input))); }
          catch (error) { return { ok:false, error:error?.message || String(error) }; }
          finally { window.__auroraPreserveFocus = Math.max(0, (Number(window.__auroraPreserveFocus) || 1) - 1); }
          // p.act.submit() dispara un click() sintético a propósito (nunca
          // mouse/teclado real de CDP) -- provider-lifecycle.js (deepseek,
          // qwen) sólo arranca a vigilar la generación con eventos
          // isTrusted:true, así que un submit por CDP nunca lo activaba: ni
          // el watcher ni el botón Stop quedaban registrados para esa tool.
          // Notificarlo directo es lo mismo que haría un click real.
          if (activated) {
            try { globalThis.__auroraProviderLifecycle?.notifySubmit?.('cdp_submit'); } catch (_) {}
          }
          const focoDespues = profundo();
          if (focoDespues !== focoAntes) {
            if (documentoTeniaFoco && focoAntes?.isConnected && typeof focoAntes.focus === 'function') {
              try { focoAntes.focus({ preventScroll:true }); } catch (_) { try { focoAntes.focus(); } catch (_) {} }
            } else {
              try { focoDespues?.blur?.(); } catch (_) {}
            }
          }
          // click() en el botón de enviar puede disparar un re-render de React
          // que vuelve a robar el foco un tick después de este mismo bloque
          // síncrono. Chequeo demorado, no bloquea el return.
          if (documentoTeniaFoco && focoAntes?.isConnected && typeof focoAntes.focus === 'function') {
            setTimeout(() => {
              if (profundo() !== focoAntes) {
                try { focoAntes.focus({ preventScroll:true }); } catch (_) { try { focoAntes.focus(); } catch (_) {} }
              }
            }, 80);
          }
          return {
            ok:activated, activated, provider:p.id,
            focoMovido:focoDespues !== focoAntes,
            focoRestaurado:profundo() === focoAntes || !documentoTeniaFoco,
          };
        })()`);
        if (!activacion?.ok) {
          return { ok:false, error:activacion?.error || 'provider_submit_rejected' };
        }
        await new Promise(resolve => setTimeout(resolve, 220));
        estado = await inspeccionar();
        if (consumido(estado)) return {
          ok:true, via:'provider_click', provider:activacion.provider,
          foco:activacion.focoMovido === true,
          focoRestaurado:activacion.focoRestaurado !== false,
        };
        return {
          ok:false,
          error:'provider_submit_unconfirmed',
          composerRetained:Boolean(String(estado?.retained || '').trim()),
          generating:Boolean(estado?.generating),
        };
      } catch (error) {
        return { ok:false, error:error?.message || String(error) };
      }
    }
    const result = await evaluarEnFrame(
      urlFragment, build(payload), targetUrl, locator,
      op === 'attach' ? EVAL_TIMEOUT_ATTACH_MS : EVAL_TIMEOUT_MS,
    );
    if (!result.ok) return result;
    try {
      return { ok: true, ...JSON.parse(result.value) };
    } catch (_) {
      return { ok: true, value: result.value };
    }
  }

  async function soltar(urlFragment, locator = {}) {
    const target = await targetPara(urlFragment, '', locator);
    if (!target.ok) return target;
    const clave = claveSource(target.source);
    const owned = propios.has(clave);
    const timer = leases.get(clave);
    if (timer && typeof clearTimeout === 'function') clearTimeout(timer);
    leases.delete(clave);
    propios.delete(clave);
    adjuntados.delete(clave);
    if (owned) {
      try { await chrome.debugger.detach(target.source); } catch (_) {}
    }
    return { ok: true, detached: owned };
  }

  const pausa = ms => new Promise(resolve => setTimeout(resolve, ms));
  const serializarFeedback = value => String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n?|\n/g, '\\n');

  // Transacción completa controlada por el service worker: inserta, confirma
  // el composer, envía por Input/CDP cuando hace falta y verifica que el sitio
  // consumió el texto. No depende de MutationObserver ni de timers del tab.
  async function feedbackReceipt(target, requestId, payload, markDelivered = false) {
    if (!requestId) return {
      ok: true, alreadyDelivered: false, resumeComposer: false,
      confirmed: markDelivered === true,
    };
    const expression = `(() => {
      const p=globalThis.__auroraRelayV2?.findProvider?.(location);
      if(!p)return JSON.stringify({ok:false,error:'sin proveedor'});
      const key='aurora:cdp_delivery:'+${JSON.stringify(String(requestId))};
      const payload=${JSON.stringify(String(payload || ''))};
      const sig=v=>{const t=String(v||'').replace(/[\\s\\uFE0E\\uFE0F]+/g,'');let h=5381;for(let i=0;i<t.length;i++)h=((h*33)^t.charCodeAt(i))>>>0;return t.length+':'+h.toString(36)};
      const ps=sig(payload), users=Array.from(p.observe?.getUserTurns?.()||[]);
      const read=n=>String(p.observe?.readUser?.(n)||n?.innerText||n?.textContent||'');
      const count=Number(p.observe?.getUserTurnCount?.()||users.length||0);
      const last=users.length?sig(read(users.at(-1))):'';
      const inp=p.observe?.getInput?.();
      const composer=inp?String(p.observe?.readInputText?.(inp)??inp.value??inp.innerText??''):'';
      const generating=Boolean(p.observe?.isGenerating?.());
      let saved=null;try{saved=JSON.parse(sessionStorage.getItem(key)||'null')}catch(_){}
      const same=Boolean(saved&&saved.payloadSig===ps);
      const baseline=Number(saved?.baselineUsers||0);
      const acceptedByTurn=Boolean(same&&saved?.state==='pending'&&count>baseline&&last===ps);
      const acceptedByGeneration=Boolean(same&&saved?.state==='pending'&&generating&&!composer.trim());
      const accepted=acceptedByTurn||acceptedByGeneration;
      const delivered=Boolean(same&&saved?.state==='delivered');
      const evidence={userCount:count,baselineUsers:baseline,lastMatches:last===ps,generating,acceptedByTurn,acceptedByGeneration};
      if(delivered)return JSON.stringify({ok:true,alreadyDelivered:true,confirmed:true,resumeComposer:false,...evidence});
      if(accepted){try{sessionStorage.setItem(key,JSON.stringify({...saved,payloadSig:ps,state:'delivered',deliveredAt:Date.now()}))}catch(_){};return JSON.stringify({ok:true,alreadyDelivered:true,confirmed:true,resumeComposer:false,...evidence})}
      if(${markDelivered ? 'true' : 'false'})return JSON.stringify({ok:true,alreadyDelivered:false,confirmed:false,resumeComposer:sig(composer)===ps,...evidence});
      if(!saved||saved.payloadSig!==ps){try{sessionStorage.setItem(key,JSON.stringify({state:'pending',payloadSig:ps,baselineUsers:count,startedAt:Date.now()}))}catch(_){}}
      return JSON.stringify({ok:true,alreadyDelivered:false,confirmed:false,resumeComposer:sig(composer)===ps,...evidence});
    })()`;
    const raw=await evaluarEnFrame(target.urlFragment,expression,target.targetUrl||'',{tabId:target.tabId,targetId:target.targetId,paneId:target.paneId});
    if(!raw.ok)return raw;
    try{return JSON.parse(raw.value)}catch(_){return {ok:false,error:'receipt inválido'}}
  }

  async function deliverFeedback({ text, requestId = null, internal = true, ...target } = {}) {
    const payload = serializarFeedback(text);
    if (!payload) return { ok: false, error: 'feedback vacío' };

    const receipt = await feedbackReceipt(target, requestId, payload);
    if (!receipt?.ok) return receipt;
    if (receipt.alreadyDelivered) return { ok: true, via: 'cdp_receipt', alreadyDelivered: true };
    const confirmarEntrega = async () => {
      const confirmation = await feedbackReceipt(target, requestId, payload, true).catch(() => null);
      return confirmation?.confirmed === true || confirmation?.alreadyDelivered === true;
    };

    

    // Registrar el receipt interno por Runtime.evaluate, pero escribir el
    // feedback exclusivamente mediante el modelo semántico del proveedor.
    if (internal) {
      const register = await evaluarEnFrame(
        target.urlFragment,
        `(() => { try { globalThis.__auroraRelayInternalDelivery?.register?.(${JSON.stringify(payload)}, { id: ${JSON.stringify(requestId)}, tool: true, cdp: true }); return JSON.stringify({ok:true}); } catch (error) { return JSON.stringify({ok:false,error:error?.message||String(error)}); } })()`,
        target.targetUrl || '',
        { tabId: target.tabId, targetId: target.targetId, paneId: target.paneId },
      );
      if (!register?.ok) return register;
    }

    let insertValue = { ok: true, resumedComposer: receipt.resumeComposer === true };
    if (!receipt.resumeComposer) {
      insertValue = await deliver({ ...target, op: 'text', payload });
      if (!insertValue?.ok) return insertValue;
    }


    // Gemini puede aceptar el texto antes de reconciliar Send. Un único click
    // inmediato deja el feedback de la tool retenido en el composer. Reintentar
    // sólo mientras ESE mismo feedback siga ahí y no haya empezado generación.
    const firma = value => String(value || '').replace(/[\s\uFE0E\uFE0F]+/g, '');
    const payloadFirma = firma(payload);
    let ultimoSubmit = null, ultimoComposer = null, ultimoEstado = null;

    for (let intentoSubmit = 0; intentoSubmit < 5; intentoSubmit += 1) {
      if (intentoSubmit) await pausa(250 + intentoSubmit * 180);
      const [antes, estadoAntes, evidenciaAntes] = await Promise.all([
        deliver({ ...target, op: 'composer' }),
        deliver({ ...target, op: 'estado' }),
        feedbackReceipt(target, requestId, payload),
      ]);
      ultimoComposer = antes; ultimoEstado = estadoAntes;
      if (evidenciaAntes?.alreadyDelivered) {
        return { ok: true, via: ultimoSubmit?.via || 'cdp_receipt', generating: estadoAntes.generando === true };
      }
      if (estadoAntes.generando === true) {
        if (await confirmarEntrega()) {
          return { ok: true, via: ultimoSubmit?.via || 'cdp_adapter', generating: true };
        }
        await pausa(250);
        continue;
      }
      let retenido = firma(antes?.texto || '');
      // Un detach/re-attach o un re-render del proveedor puede vaciar el
      // composer sin haber creado ningún turno. Vacío no es ACK: reinsertar
      // el mismo payload (protegido por receipt/requestId) y volver a enviar.
      if (antes.ok && !retenido) {
        insertValue = await deliver({ ...target, op: 'text', payload });
        if (!insertValue?.ok) {
          ultimoSubmit = insertValue;
          continue;
        }
        const reinsertado = await deliver({ ...target, op: 'composer' });
        ultimoComposer = reinsertado;
        retenido = firma(reinsertado?.texto || '');
      }
      if (antes.ok && retenido && !retenido.includes(payloadFirma))
        return { ok: false, error: 'el composer cambió antes de enviar el feedback por CDP', submissionUnconfirmed: true };
      if (!retenido.includes(payloadFirma)) continue;

      ultimoSubmit = await deliver({ ...target, op: 'submit' });
      for (let poll = 0; poll < 6; poll += 1) {
        await pausa(150 + poll * 60);
        const [composer, state, evidencia] = await Promise.all([
          deliver({ ...target, op: 'composer' }),
          deliver({ ...target, op: 'estado' }),
          feedbackReceipt(target, requestId, payload),
        ]);
        ultimoComposer = composer; ultimoEstado = state;
        if (evidencia?.alreadyDelivered) {
          return { ok: true, via: ultimoSubmit?.via || 'cdp_receipt', generating: state.generando === true };
        }
        if (state.generando === true && await confirmarEntrega()) {
          return { ok: true, via: ultimoSubmit?.via || 'cdp_adapter', generating: true };
        }
      }
    }
    return {
      ok: false,
      error: ultimoSubmit?.error || 'el proveedor no consumió el feedback por CDP',
      submissionUnconfirmed: true,
      composerRetained: Boolean(ultimoComposer?.ok && String(ultimoComposer.texto || '').trim()),
      generating: ultimoEstado?.generando === true,
    };
  }

  globalThis.AuroraCdpDeliver = Object.freeze({
    deliver, deliverFeedback, evaluarEnFrame, soltar, resolverTarget: targetPara,
    ops: [...Object.keys(OPS), 'screenshot'],
    adjuntados: () => [...adjuntados],
    targetsPorPane: () => Object.fromEntries(targetPorPane),
  });
})();
