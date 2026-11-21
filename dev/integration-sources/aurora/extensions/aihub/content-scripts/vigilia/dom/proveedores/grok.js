(() => {
  'use strict';

  // Vigilia comparte el adapter Relay V2: no mantiene selectores duplicados.
  const adapter = () => {
    const value = globalThis.__auroraRelayV2?.findProvider?.(location);
    return value?.id === 'grok' ? value : null;
  };
  const observe = () => adapter()?.observe || null;
  const act = () => adapter()?.act || null;

  const disponible = nodo => Boolean(
    nodo && nodo.isConnected !== false && nodo.disabled !== true
    && String(nodo.getAttribute?.('aria-disabled') || '').toLowerCase() !== 'true'
    && nodo.getAttribute?.('aria-hidden') !== 'true'
    && !nodo.hidden,
  );

  const driver = {
    id: 'grok',
    version: 1,
    aplica: loc => String(loc?.hostname || '').toLowerCase() === 'grok.com',

    nodoGeneracion: () => observe()?.getStopControl?.() || null,
    estaGenerando: () => {
      const state = globalThis.__auroraProviderLifecycle?.snapshot?.();
      if (state?.adapter === 'grok') return state.generating === true;
      return Boolean(observe()?.isGenerating?.());
    },
    raizEstable: () => document.querySelector('main') || document.body,
    atributosVigilados: ['aria-label', 'aria-busy', 'disabled', 'class'],

    turnosDelModelo: () => observe()?.getAssistantTurns?.() || [],
    raizTurnos: () => document.querySelector('main') || document.body,
    idTurno: turno => observe()?.getTurnId?.(turno) || null,
    leerTurno: turno => observe()?.readAssistant?.(turno) || '',
    zonaVisible: turno => {
      const node = observe()?.getTextNode?.(turno);
      return node ? [node] : [];
    },
    zonaEditor: turno => [...(turno?.querySelectorAll?.('pre code, pre, [data-testid="code-block"]') || [])],
    desplegar: () => 0,

    composer: () => observe()?.getInput?.() || null,
    botonEnviar: () => {
      const api = observe();
      const input = api?.getInput?.();
      if (!input || input.ownerDocument !== document) return null;
      const button = api?.getSendControl?.() || null;
      return disponible(button) ? button : null;
    },
    leerComposer: input => observe()?.readInputText?.(input)
      ?? String(input?.innerText ?? input?.textContent ?? input?.value ?? ''),
    insertar: async (input, text) => Boolean(await act()?.insertText?.(input, text)),
    adjuntarArchivos: async payload => Boolean(await act()?.attachFiles?.(payload)),
    tieneAdjuntos: () => Boolean(document.querySelector('[data-testid^="asset-"]')),

    saltoDeLinea: '\\n',
    maximoInline: 30000,
  };

  globalThis.__vigiliaContrato?.registrar(driver);
  globalThis.__vigiliaDriverGrok = driver;
})();
