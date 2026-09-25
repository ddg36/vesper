(() => {
  'use strict';

  const adapter = () => {
    const value = globalThis.__vesperRelayV2?.findProvider?.(location);
    return value?.id === 'deepseek' ? value : null;
  };
  const observe = () => adapter()?.observe || null;
  const act = () => adapter()?.act || null;

  const generandoAhora = () => {
    // STOP desaparece antes de que React termine de materializar el último
    // code block. El lifecycle conserva `active` durante su doble lectura de
    // estabilidad; Vigilia no debe interpretar ese intervalo como fin.
    const lifecycle = globalThis.__vesperProviderLifecycleState?.();
    if (lifecycle?.active) return true;
    const state = globalThis.__vesperProviderLifecycle?.snapshot?.();
    if (state?.adapter === 'deepseek') return state.generating === true;
    return Boolean(observe()?.isGenerating?.());
  };

  const driver = {
    id: 'deepseek',
    aplica: loc => /(^|\.)deepseek\.com$/i.test(loc.hostname),

    nodoGeneracion: () => observe()?.getStopControl?.() || null,
    estaGenerando: generandoAhora,
    raizEstable: () => document.body,
    // provider-lifecycle cambia este atributo a `end` sólo después de releer
    // el turno completo y comprobar que su firma quedó estable.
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
    zonaEditor: turno => [...(turno?.querySelectorAll?.('.md-code-block pre, .md-code-block code') || [])],
    desplegar: () => 0,

    composer: () => observe()?.getInput?.() || null,
    botonEnviar: () => observe()?.getSendControl?.() || null,
    leerComposer: input => observe()?.readInputText?.(input)
      ?? String(input?.innerText ?? input?.textContent ?? input?.value ?? ''),
    tieneAdjuntos: () => Boolean(observe()?.hasAttachments?.()),
    insertar: async (input, text) => Boolean(await act()?.insertText?.(input, text)),
    adjuntarArchivos: async payload => Boolean(await act()?.attachFiles?.(payload)),

    saltoDeLinea: '\n',
    // NOTA: este driver no declara maximoInline. Por lo tanto, el multipart
    // CDP no se activa para DeepSeek. Si se mide un límite real del composer,
    // agregar aquí `maximoInline: N` y se habilitará automáticamente.
  };

  globalThis.__vigiliaContrato?.registrar(driver);
  globalThis.__vigiliaDriverDeepseek = driver;
})();
