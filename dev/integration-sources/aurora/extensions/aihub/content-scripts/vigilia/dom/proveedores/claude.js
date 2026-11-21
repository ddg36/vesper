(() => {
  'use strict';

  const adapter = () => {
    const value = globalThis.__auroraRelayV2?.findProvider?.(location);
    return value?.id === 'claude' ? value : null;
  };
  const observe = () => adapter()?.observe || null;
  const act = () => adapter()?.act || null;

  const driver = {
    id: 'claude',
    // /code/* es Claude Code: lo atiende claude-code.js, con su propio DOM.
    aplica: loc => /(^|\.)claude\.ai$/i.test(loc.hostname) && !/^\/code(\/|$)/.test(loc.pathname),

    nodoGeneracion: () => observe()?.getStopControl?.() || null,
    estaGenerando: () => Boolean(observe()?.isGenerating?.()),
    raizEstable: () => document.body,

    turnosDelModelo: () => observe()?.getAssistantTurns?.() || [],
    idTurno: turno => observe()?.getTurnId?.(turno) || null,
    leerTurno: turno => observe()?.readAssistant?.(turno) || '',
    zonaVisible: turno => {
      const node = observe()?.getTextNode?.(turno);
      return node ? [node] : [];
    },
    zonaEditor: turno => [...(turno?.querySelectorAll?.('pre code') || [])],
    desplegar: () => 0,

    composer: () => observe()?.getInput?.() || null,
    botonEnviar: () => observe()?.getSendControl?.() || null,
    leerComposer: input => observe()?.readInputText?.(input)
      ?? String(input?.innerText ?? input?.textContent ?? input?.value ?? ''),
    tieneAdjuntos: () => Boolean(observe()?.hasAttachments?.()),
    insertar: async (input, text) => Boolean(await act()?.insertText?.(input, text)),
    // Puente al relay: un resultado de tool con imagen (read sobre un .png)
    // se adjunta al composer real de Claude via attachFiles del adaptador V2,
    // igual que deepseek/gemini/kimi/chatgpt. Sin esto, el escritor aborta con
    // "este proveedor todavia no soporta adjuntar archivos".
    adjuntarArchivos: async payload => Boolean(await act()?.attachFiles?.(payload)),

    saltoDeLinea: '\n',
  };

  globalThis.__vigiliaContrato?.registrar(driver);
  globalThis.__vigiliaDriverClaude = driver;
})();
