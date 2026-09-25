(() => {
  'use strict';

  const BOTON = '#composer-submit-button';
  const COMPOSER = '#prompt-textarea';

  let submitInFlight = false;

  // ChatGPT cambió el testid del botón de enviar de `#composer-submit-button` a
  // `button[data-testid="send-button"]`. El adapter Relay V2 ya conoce los
  // selectores vigentes, así que lo preferimos; si no está cargado, caemos al
  // selector histórico como último recurso.
  const adapterV2 = () => globalThis.__vesperRelayV2?.findProvider?.(location) || null;

  const nodoEnviar = () => {
    const adapter = adapterV2();
    if (adapter?.observe?.getSendControl) {
      const b = adapter.observe.getSendControl();
      if (b) return b;
    }
    return document.querySelector(BOTON);
  };

  const nodoDetener = () => {
    const adapter = adapterV2();
    if (adapter?.observe?.getStopControl) {
      const b = adapter.observe.getStopControl();
      if (b) return b;
    }
    return document.querySelector('button[data-testid="stop-button"]');
  };

  const vtrace = (paso, datos = {}) => {
    try {
      console.log('[VTRACE]', paso, {
        ...datos,
        top: typeof window !== 'undefined' ? window.top === window : null,
        href: typeof location !== 'undefined' ? location.href : null,
        ts: Date.now(),
      });
    } catch (_) {}
  };

  const driver = {
    id: 'chatgpt',
    aplica: loc => /(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$/.test(loc.hostname),

    // Sin esto el lector caía a zonaVisible (textContent de .markdown): ChatGPT
    // no rinde cercos ```json ahí, así que un turno con varias tools se leía sin
    // delimitadores y sólo se detectaba una. readAssistant del relay reconstruye
    // markdown con un cerco por CADA bloque de código. Igual que claude/deepseek.
    leerTurno: turno => adapterV2()?.observe?.readAssistant?.(turno) || '',

    nodoGeneracion: () => nodoEnviar(),
    estaGenerando: () =>
      nodoDetener() != null,
    raizEstable: () => document.querySelector('form') || document.body,
    atributosVigilados: ['data-testid'],

    // `Worked for` es hermano del div assistant dentro del mismo section.
    // El relay semántico ya conserva ese section exterior cuando existe
    // razonamiento; Vigilia debe censar exactamente el mismo scope.
    turnosDelModelo: () => {
      const turnos = adapterV2()?.observe?.getAssistantTurns?.();
      return Array.isArray(turnos)
        ? [...turnos]
        : [...document.querySelectorAll('[data-message-author-role="assistant"]')];
    },
    raizTurnos: () => document.querySelector('main') || document.body,
    idTurno: turno => turno?.getAttribute('data-message-id')
      || turno?.querySelector?.('[data-message-id]')?.getAttribute('data-message-id')
      || null,

    zonaVisible: turno => [...(turno?.querySelectorAll('.markdown') || [])]
      .filter(n => !n.closest('.cm-editor')),

    zonaEditor: turno => [...(turno?.querySelectorAll('.cm-content, .cm-editor') || [])],

    desplegar: () => 0,

    composer: () => document.querySelector(COMPOSER),

    botonEnviar: () => {
      const b = nodoEnviar();
      if (!b || b.disabled || nodoDetener()) return null;
      const testid = b.getAttribute?.('data-testid');
      return testid === 'stop-button' ? null : b;
    },

    leerComposer: nodo => {
      const adapter = globalThis.__vesperRelayV2?.findProvider?.(location);
      return adapter?.observe?.readInputText?.(nodo)
        ?? String(nodo?.innerText ?? nodo?.textContent ?? nodo?.value ?? '');
    },
    tieneAdjuntos: () => {
      const adapter = globalThis.__vesperRelayV2?.findProvider?.(location);
      return Boolean(adapter?.observe?.hasAttachments?.());
    },
    adjuntarArchivos: async payload => Boolean(await adapterV2()?.act?.attachFiles?.(payload)),
    limpiarComposer: async nodo => {
      const adapter = globalThis.__vesperRelayV2?.findProvider?.(location);
      if (adapter?.id === 'chatgpt' && typeof adapter.act?.clearInput === 'function') {
        return Boolean(await adapter.act.clearInput(nodo));
      }
      nodo.focus();
      document.execCommand('selectAll', false, null);
      return document.execCommand('delete', false, null);
    },
    insertar: async (nodo, texto) => {
      const adapter = globalThis.__vesperRelayV2?.findProvider?.(location);
      if (adapter?.id === 'chatgpt' && typeof adapter.act?.insertText === 'function') {
        return Boolean(await adapter.act.insertText(nodo, texto));
      }
      nodo.focus();
      return document.execCommand('insertText', false, texto);
    },

    enviarConfirmado: (input, boton, contexto = {}) => new Promise(resolve => {
      const adapter = globalThis.__vesperRelayV2?.findProvider?.(location);
      const api = adapter?.observe;
      const acciones = adapter?.act;
      const esperado = String(contexto?.texto || '');
      if (!api || !acciones || !input || !boton || !esperado.trim()) {
        resolve({ ok: false, reason: 'ChatGPT no expone una entrega verificable' });
        return;
      }
      if (submitInFlight) {
        vtrace('enviarConfirmado_submitInFlight', { esperado: esperado.slice(0, 80) });
        resolve({ ok: false, reason: 'ChatGPT ya está confirmando otro envío' });
        return;
      }

      const compactar = value => String(value || '').replace(/[\s`]+/g, '');
      const firmaEsperada = compactar(esperado);
      const composerVivo = () => api.getInput?.() || document.querySelector(COMPOSER) || input;
      const textoDelTurno = nodo => {
        if (!nodo) return '';
        try {
          const copia = nodo.cloneNode(true);
          copia.querySelectorAll?.('button').forEach(b => b.remove());
          return copia.textContent || '';
        } catch (_) {
          return nodo.textContent || '';
        }
      };

      const actual = nodoEnviar();
      const composer = composerVivo();
      const texto = String(api.readInputText?.(composer)
        ?? composer?.innerText ?? composer?.textContent ?? composer?.value ?? '');
      const actualTestid = actual?.getAttribute?.('data-testid');
      const stop = nodoDetener();
      vtrace('enviarConfirmado_preflight', {
        hayBoton: Boolean(actual), conectado: actual?.isConnected !== false,
        disabled: Boolean(actual?.disabled), testid: actualTestid || null,
        hayStop: Boolean(stop), textoCompleto: compactar(texto).includes(firmaEsperada),
        mismoBoton: Boolean(actual && boton && actual === boton),
      });
      if (!actual || actual.isConnected === false || actual.disabled || actualTestid === 'stop-button'
          || stop || !compactar(texto).includes(firmaEsperada)) {
        resolve({ ok: false, reason: 'ChatGPT no permaneció listo antes de activar Send' });
        return;
      }

      const antes = api.getUserTurns?.() || [];
      const nodosAntes = new WeakSet(antes);
      const idsAntes = new Set(antes.map(n => api.getTurnId?.(n)).filter(Boolean));
      let observer = null;
      let cerrado = false;

      const terminar = resultado => {
        if (cerrado) return;
        cerrado = true;
        submitInFlight = false;
        try { observer?.disconnect(); } catch (_) {}
        try { globalThis.removeEventListener?.('message', alGeneracion); } catch (_) {}
        vtrace('enviarConfirmado_terminar', {
          ok: resultado?.ok, reason: resultado?.reason || null,
          signal: resultado?.signal || null, turnId: resultado?.turnId || null,
        });
        resolve(resultado);
      };

      const turnoPropio = () => {
        const nuevos = (api.getUserTurns?.() || []).filter(node => {
          const id = api.getTurnId?.(node) || '';
          return !nodosAntes.has(node) && !(id && idsAntes.has(id));
        });
        if (!nuevos.length) return null;
        return nuevos.find(node => compactar(textoDelTurno(node)).includes(firmaEsperada)) || null;
      };

      const inspeccionar = () => {
        if (cerrado) return;
        if (nodoDetener()) {
          terminar({ ok: true, signal: 'stop_button_on' });
          return;
        }
        const turno = turnoPropio();
        if (!turno) return;
        terminar({
          ok: true,
          signal: 'own_user_turn',
          turnId: api.getTurnId?.(turno) || null,
        });
      };

      function alGeneracion(evento) {
        const data = evento?.data;
        if ((evento.source && evento.source !== globalThis)
            || data?.type !== 'VESPER_PROVIDER_GENERATION') return;
        if (data.adapter && data.adapter !== 'chatgpt') return;
        if (data.phase !== 'start') return;
        terminar({ ok: true, signal: 'provider_generation_start' });
      }

      submitInFlight = true;
      observer = new MutationObserver(inspeccionar);
      observer.observe(document.body, {
        childList: true, subtree: true, characterData: true,
        attributes: true, attributeFilter: ['data-testid', 'disabled'],
      });
      globalThis.addEventListener?.('message', alGeneracion);

      try {
        actual.click();
        vtrace('enviarConfirmado_click', {
          testid: actual.getAttribute?.('data-testid') || null,
          conectado: actual.isConnected !== false,
        });
      } catch (error) {
        terminar({ ok: false, reason: error?.message || 'ChatGPT no aceptó la activación de Send' });
        return;
      }
      queueMicrotask(inspeccionar);
    }),

    // El escritor serializa el contenido a una sola linea fisica con escapes
    // literales (ver escritor.js). El separador debe ser la CADENA de 2 chars
    // "backslash + n" (no el control char 0x0A), sino ChatGPT crearia <p> por
    // salto. En JS eso se escribe '\\n' (dos caracteres visibles).
    separadorEscape: '\\n',
    // Tope de ChatGPT para el composer: el boton send se bloquea ("too long")
    // por encima de ~1.05M caracteres. Con margen fijamos 800K para que el
    // multipart parte antes de llegar al limite y el send nunca se bloquee.
    maximoInline: 800_000,
  };

  globalThis.__vigiliaContrato?.registrar(driver);
  globalThis.__vigiliaDriverChatgpt = driver;
})();
