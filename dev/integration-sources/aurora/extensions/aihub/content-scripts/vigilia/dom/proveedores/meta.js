(() => {
  'use strict';

  const adapter = () => {
    const value = globalThis.__auroraRelayV2?.findProvider?.(location);
    return value?.id === 'meta' ? value : null;
  };
  const observe = () => adapter()?.observe || null;
  const act = () => adapter()?.act || null;
  const generandoAhora = () => {
    const lifecycle = globalThis.__auroraProviderLifecycleState?.();
    if (lifecycle?.active) return true;
    const state = globalThis.__auroraProviderLifecycle?.snapshot?.();
    if (state?.adapter === 'meta') return state.generating === true;
    return Boolean(observe()?.isGenerating?.());
  };

  // Comparte la lectura del Provider Adapter con Aurora Chat: Vigilia no
  // duplica selectores de Meta AI ni diverge cuando su DOM cambia.
  const driver = {
    id: 'meta',
    aplica: loc => /(^|\.)meta\.ai$/i.test(loc.hostname),
    nodoGeneracion: () => observe()?.getStopControl?.() || null,
    estaGenerando: generandoAhora,
    raizEstable: () => document.body,
    atributosVigilados: [
      'class', 'aria-disabled', 'disabled', 'aria-busy',
      'data-streaming-state', 'data-streaming-complete',
      'data-aurora-provider-lifecycle',
    ],
    turnosDelModelo: () => observe()?.getAssistantTurns?.() || [],
    raizTurnos: () => document.body,
    idTurno: turno => observe()?.getTurnId?.(turno) || null,
    leerTurno: turno => observe()?.readAssistant?.(turno) || '',
    turnoCompleto: turno => Boolean(observe()?.isComplete?.(turno)),
    zonaVisible: turno => {
      const node = observe()?.getTextNode?.(turno);
      return node ? [node] : [];
    },
    zonaEditor: turno => [...(turno?.querySelectorAll?.('.ur-code-block pre, pre, code') || [])],
    desplegar: () => 0,
    composer: () => observe()?.getInput?.() || null,
    botonEnviar: () => observe()?.getSendControl?.() || null,
    editorVisible: () => document.querySelector('[role="textbox"][contenteditable="true"]'),
    leerComposer: input => String(input?.value ?? input?.innerText ?? input?.textContent ?? ''),
    tieneAdjuntos: () => false,
    insertar: async (input, text) => Boolean(await act()?.insertText?.(input, text)),
    saltoDeLinea: '\n',
  };

  globalThis.__vigiliaContrato?.registrar(driver);
  globalThis.__vigiliaDriverMeta = driver;
})();
