(() => {
  'use strict';

  const adapter = () => {
    const value = globalThis.__auroraRelayV2?.findProvider?.(location);
    return value?.id === 'gemini' ? value : null;
  };
  const observe = () => adapter()?.observe || null;
  const act = () => adapter()?.act || null;
  let submitInFlight = false;
  const perteneceAlProveedor = nodo => Boolean(nodo
    && (!nodo.ownerDocument || nodo.ownerDocument === document));
  const sendDisponible = boton => Boolean(boton
    && perteneceAlProveedor(boton)
    && boton.isConnected !== false
    && boton.disabled !== true
    && String(boton.getAttribute?.('aria-disabled') || '').toLowerCase() !== 'true');

  const driver = {
    id: 'gemini',
    version: 3,
    aplica: loc => /(^|\.)gemini\.google\.com$/i.test(loc.hostname),

    nodoGeneracion: () => observe()?.getStopControl?.() || null,
    estaGenerando: () => {
      const state = globalThis.__auroraProviderLifecycle?.snapshot?.();
      if (state?.adapter === 'gemini') return state.generating === true;
      return Boolean(observe()?.isGenerating?.());
    },
    raizEstable: () => document.querySelector('chat-app, main') || document.body,
    atributosVigilados: ['aria-label', 'aria-busy', 'class'],

    turnosDelModelo: () => observe()?.getAssistantTurns?.() || [],
    raizTurnos: () => document.querySelector('main, chat-app') || document.body,
    idTurno: turno => observe()?.getTurnId?.(turno) || null,
    leerTurno: turno => observe()?.readAssistant?.(turno) || '',
    zonaVisible: turno => {
      const node = observe()?.getTextNode?.(turno);
      return node ? [node] : [];
    },
    zonaEditor: turno => [...(turno?.querySelectorAll?.('code-block code, code-block') || [])],
    desplegar: () => 0,

    composer: () => observe()?.getInput?.() || null,
    botonEnviar: () => {
      const api = observe();
      if (!api?.isReadyForDelivery?.()) return null;
      const input = api.getInput?.() || null;
      if (!perteneceAlProveedor(input)) return null;
      const send = api.getSendControl?.({ visible: false }) || input;
      return sendDisponible(send) ? send : null;
    },
    leerComposer: input => observe()?.readInputText?.(input)
      ?? String(input?.innerText ?? input?.textContent ?? input?.value ?? ''),
    tieneAdjuntos: () => Boolean(observe()?.hasAttachments?.()),
    insertar: async (input, text) => Boolean(await act()?.insertText?.(input, text)),
    limpiarComposer: async input => Boolean(await act()?.clearInput?.(input)),
    adjuntarArchivos: async payload => Boolean(await act()?.attachFiles?.(payload)),
    enviarConfirmado: (input, boton, contexto = {}) => new Promise(resolve => {
      const api = observe();
      const acciones = act();
      const esperado = String(contexto?.texto || '');
      if (!api || !acciones || !perteneceAlProveedor(input)
          || !perteneceAlProveedor(boton) || !esperado.trim()) {
        resolve({ ok: false, reason: 'Gemini no expone una entrega verificable' });
        return;
      }
      const sendActual = api.getSendControl?.({ visible: false }) || input;
      if (submitInFlight || !api.isReadyForDelivery?.() || !sendDisponible(sendActual)) {
        resolve({ ok: false, reason: submitInFlight
          ? 'Gemini ya está confirmando otro envío'
          : 'Gemini dejó de estar listo antes de activar Send' });
        return;
      }
      submitInFlight = true;

      const iniciarEnvio = () => {
        const apiActual = observe();
        const sendEstable = apiActual?.getSendControl?.({ visible: false }) || input;
        const textoEstable = String(apiActual?.readInputText?.(input)
          ?? input.innerText ?? input.textContent ?? input.value ?? '');
        // Angular reemplaza el nodo físico de Send después de actualizar Quill.
        // La identidad del elemento no es un contrato estable: validamos el
        // control vigente y act.submit() vuelve a adquirirlo al hacer clic.
        if (!apiActual?.isReadyForDelivery?.() || !sendDisponible(sendEstable)
            || !textoEstable.replace(/\s+/g, '').includes(esperado.replace(/\s+/g, ''))) {
          submitInFlight = false;
          resolve({ ok: false, reason: 'Gemini no permaneció estable antes de activar Send' });
          return;
        }

      const compactar = value => String(value || '').replace(/[\s`]+/g, '');
      const firmaEsperada = compactar(esperado);
      const turnosAntes = api.getUserTurns?.() || [];
      const nodosAntes = new WeakSet(turnosAntes);
      const idsAntes = new Set(turnosAntes.map(node => api.getTurnId?.(node)).filter(Boolean));
      const selectorError = '[role="alert"], .mat-mdc-snack-bar-container, mat-snack-bar-container, snack-bar-container';
      const erroresPrevios = new Map([...document.querySelectorAll(selectorError)]
        .map(node => [node, String(node.innerText || node.textContent || '').trim()]));
      let cerrado = false;
      let limite = null;
      let estabilidad = null;
      let reintento = null;
      let observer = null;

      const textoActual = () => String(api.readInputText?.(input)
        ?? input.innerText ?? input.textContent ?? input.value ?? '').trim();
      const errorNuevo = () => [...document.querySelectorAll(selectorError)].find(node => {
        const texto = String(node.innerText || node.textContent || '').trim();
        const previo = erroresPrevios.get(node);
        return /(?:error|produjo un error|1095)/i.test(texto)
          && (!erroresPrevios.has(node) || texto !== previo);
      });
      const turnoPropio = () => (api.getUserTurns?.() || []).find(node => {
        const id = api.getTurnId?.(node) || '';
        if (nodosAntes.has(node) || (id && idsAntes.has(id))) return false;
        const texto = compactar(node.innerText || node.textContent || '');
        return texto.includes(firmaEsperada);
      });
      const terminar = resultado => {
        if (cerrado) return;
        cerrado = true;
        submitInFlight = false;
        try { observer?.disconnect(); } catch (_) {}
        clearTimeout(limite);
        clearTimeout(estabilidad);
        clearTimeout(reintento);
        resolve(resultado);
      };
      const inspeccionar = () => {
        if (cerrado) return;
        const error = errorNuevo();
        if (error) {
          terminar({ ok: false, reason: String(error.innerText || error.textContent || 'Gemini rechazó el envío').trim() });
          return;
        }
        const turno = turnoPropio();
        if (turno && !estabilidad) {
          const idCandidato = api.getTurnId?.(turno) || null;
          estabilidad = setTimeout(() => {
            estabilidad = null;
            const errorTardio = errorNuevo();
            if (errorTardio) {
              terminar({ ok: false, reason: String(errorTardio.innerText || errorTardio.textContent || 'Gemini rechazó el envío').trim() });
              return;
            }
            const sigue = (api.getUserTurns?.() || []).some(node =>
              node === turno || (idCandidato && api.getTurnId?.(node) === idCandidato))
              // Angular puede desmontar y recrear el user-query después del
              // click. En ese caso cambia tanto el nodo como el ID generado,
              // pero turnoPropio conserva la firma exacta y las guardas contra
              // turnos que ya existían antes de este envío.
              || Boolean(turnoPropio());
            const devuelto = compactar(textoActual()).includes(firmaEsperada);
            if (!sigue || devuelto) {
              terminar({ ok: false, reason: 'Gemini revirtió el turno enviado; el resultado quedó conservado para reintento' });
              return;
            }
            terminar({ ok: true, signal: 'stable_matching_user_turn', turnId: idCandidato });
          }, 2500);
        }
      };

      observer = new MutationObserver(inspeccionar);
      observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
      limite = setTimeout(() => terminar({
        ok: false,
        reason: textoActual()
          ? 'Gemini no confirmó este envío; el resultado quedó conservado en el composer'
          : 'Gemini vació el composer, pero no apareció el turno exacto enviado por Aurora',
      }), 30000);

      let activado = false;
      try { activado = Boolean(acciones.submit?.(input)); } catch (_) {}
      if (!activado) {
        terminar({ ok: false, reason: 'Gemini no aceptó la activación de Send' });
        return;
      }
      // Gemini puede aceptar el click programático y, aun así, perderlo al
      // recrear el botón Angular justo después de una inserción grande (caso
      // típico del feedback de una Aurora Tool). Si el composer conserva la
      // firma, no apareció ningún turno nuevo y tampoco nació Stop, el primer
      // click no produjo efecto: reacquirimos Send y hacemos un único retry.
      reintento = setTimeout(() => {
        if (cerrado || turnoPropio() || observe()?.isGenerating?.()) return;
        const textoRetenido = compactar(textoActual()).includes(firmaEsperada);
        const sendRetenido = observe()?.getSendControl?.({ visible: false });
        if (!textoRetenido || !sendDisponible(sendRetenido)) return;
        try { acciones.submit?.(observe()?.getInput?.() || input); } catch (_) {}
        queueMicrotask(inspeccionar);
      }, 1400);
      queueMicrotask(inspeccionar);
      };
      setTimeout(iniciarEnvio, 1000);
    }),

    saltoDeLinea: '\n',
    maximoInline: 30_000,
  };

  globalThis.__vigiliaContrato?.registrar(driver);
  globalThis.__vigiliaDriverGemini = driver;
})();
