(() => {
  'use strict';

  const adapter = () => {
    const value = globalThis.__vesperRelayV2?.findProvider?.(location);
    return value?.id === 'qwen' ? value : null;
  };
  const observe = () => adapter()?.observe || null;
  const act = () => adapter()?.act || null;

  const generandoAhora = () => {
    const lifecycle = globalThis.__vesperProviderLifecycleState?.();
    if (lifecycle?.active) return true;
    const state = globalThis.__vesperProviderLifecycle?.snapshot?.();
    if (state?.adapter === 'qwen') return state.generating === true;
    return Boolean(observe()?.isGenerating?.());
  };

  // Comparte lectura y escritura con el Provider Adapter de Qwen para que
  // Relay y Vigilia no mantengan dos juegos de selectores que puedan divergir.
  const driver = {
    id: 'qwen',
    aplica: loc => /(^|\.)chat\.qwen\.ai$/i.test(loc.hostname),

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
    zonaEditor: turno => [...(turno?.querySelectorAll?.('.monaco-editor, .view-lines, pre, code') || [])],
    desplegar: () => 0,

    composer: () => observe()?.getInput?.() || null,
    botonEnviar: () => observe()?.getSendControl?.() || null,
    leerComposer: input => String(input?.value ?? input?.innerText ?? input?.textContent ?? ''),
    insertar: async (input, text) => Boolean(await act()?.insertText?.(input, text)),

    saltoDeLinea: '\n',
  };

  globalThis.__vigiliaContrato?.registrar(driver);
  globalThis.__vigiliaDriverQwen = driver;
})();
