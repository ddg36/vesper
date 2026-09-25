(() => {
  'use strict';

  const adapter = () => {
    const value = globalThis.__vesperRelayV2?.findProvider?.(location);
    return value?.id === 'kimi' ? value : null;
  };
  const observe = () => adapter()?.observe || null;
  const act = () => adapter()?.act || null;
  const generandoAhora = () => {
    const lifecycle = globalThis.__vesperProviderLifecycleState?.();
    if (lifecycle?.active) return true;
    const state = globalThis.__vesperProviderLifecycle?.snapshot?.();
    if (state?.adapter === 'kimi') return state.generating === true;
    return Boolean(observe()?.isGenerating?.());
  };

  // Comparte la lectura del Provider Adapter con Vesper Chat: Vigilia no
  // duplica selectores de Kimi ni diverge cuando su DOM cambia.
  const driver = {
    id: 'kimi',
    aplica: loc => /(^|\.)(kimi\.com|kimi\.ai|kimi\.moonshot\.cn)$/i.test(loc.hostname),
    nodoGeneracion: () => observe()?.getStopControl?.() || null,
    estaGenerando: generandoAhora,
    raizEstable: () => document.body,
    atributosVigilados: [
      'class', 'aria-disabled', 'disabled', 'aria-busy',
      'data-vesper-provider-lifecycle',
    ],
    turnosDelModelo: () => observe()?.getAssistantTurns?.() || [],
    raizTurnos: () => document.body,
    idTurno: turno => observe()?.getTurnId?.(turno) || null,
    leerTurno: turno => observe()?.readAssistant?.(turno) || '',
    zonaVisible: turno => {
      const node = observe()?.getTextNode?.(turno);
      return node ? [node] : [];
    },
    zonaEditor: turno => [...(turno?.querySelectorAll?.('pre, code') || [])],
    desplegar: () => 0,
    composer: () => observe()?.getInput?.() || null,
    botonEnviar: () => observe()?.getSendControl?.() || null,
    leerComposer: input => observe()?.readInputText?.(input)
      ?? String(input?.innerText ?? input?.textContent ?? input?.value ?? ''),
    tieneAdjuntos: () => Boolean(observe()?.hasAttachments?.()),
    insertar: async (input, text) => Boolean(await act()?.insertText?.(input, text)),
    adjuntarArchivos: async payload => Boolean(await act()?.attachFiles?.(payload)),
    saltoDeLinea: '\n',
  };

  globalThis.__vigiliaContrato?.registrar(driver);
  globalThis.__vigiliaDriverKimi = driver;
})();
