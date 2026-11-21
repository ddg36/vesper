(() => {
  'use strict';

  const adapter = () => {
    const value = globalThis.__auroraRelayV2?.findProvider?.(location);
    return value?.id === 'claude-code' ? value : null;
  };
  const observe = () => adapter()?.observe || null;
  const act = () => adapter()?.act || null;

  const driver = {
    id: 'claude-code',
    aplica: loc => /(^|\.)claude\.ai$/i.test(loc.hostname) && /^\/code(\/|$)/.test(loc.pathname),

    nodoGeneracion: () => observe()?.getStopControl?.() || null,
    estaGenerando: () => Boolean(observe()?.isGenerating?.()),
    raizEstable: () => document.body,

    turnosDelModelo: () => observe()?.getAssistantTurns?.() || [],
    idTurno: turno => observe()?.getTurnId?.(turno) || null,
    leerTurno: turno => observe()?.readAssistant?.(turno) || '',
    zonaVisible: turno => observe()?.getTurnParts?.(turno) || (turno ? [turno] : []),
    // No hay pre/code acá: el bloque de código vive en data-code-text.
    zonaEditor: turno => (observe()?.getTurnParts?.(turno) || [turno])
      .flatMap(parte => [...(parte?.querySelectorAll?.('[data-code-text]') || [])]),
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
  globalThis.__vigiliaDriverClaudeCode = driver;
})();
