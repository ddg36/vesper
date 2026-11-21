(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    input: ['[data-testid="code-prompt-input"]', 'div.tiptap.ProseMirror[contenteditable="true"][aria-label="Prompt"]'],
    send: ['button[aria-label="Send"]'],
    stop: ['button[aria-label="Stop"]'],
    fileInput: ['#chat-input-file-upload-epitaxy', 'input[type="file"]'],
    attachmentPreview: ['[data-cds-attachment]'],
  });

  const first = (selectors, root = document) => selectors.map(s => {
    try { return root.querySelector(s); } catch (_) { return null; }
  }).find(Boolean) || null;

  const all = (selectors, root = document) => {
    const out = [];
    for (const selector of selectors) {
      try { out.push(...root.querySelectorAll(selector)); } catch (_) {}
    }
    return [...new Set(out)];
  };

  // Cada mensaje es [role="article"][data-entry-key]. Los turnos de Claude
  // llevan un entry-key con prefijo "msg_"; los del usuario, un UUID pelado.
  // No hay data-is-streaming ni .font-claude-response acá: es una app
  // totalmente distinta al chat clásico de claude.ai.
  const ARTICLE_SELECTOR = '[role="article"][data-entry-key]';
  const esEntradaAsistente = key => /^msg_/.test(String(key || ''));
  const articulos = () => all([ARTICLE_SELECTOR]);
  const assistantTurns = () => articulos().filter(el => esEntradaAsistente(el.getAttribute('data-entry-key')));
  const userArticles = () => articulos().filter(el => !esEntradaAsistente(el.getAttribute('data-entry-key')));
  const turnId = turn => turn?.getAttribute?.('data-entry-key') || '';
  // Un mensaje con tool-use de la nube se parte en varios items con la misma
  // data-entry-key; sólo el item 0 lleva role="article". El texto (y el bloque
  // de tool) posterior a esa tool vive en los items siguientes.
  const turnParts = turn => {
    const key = turnId(turn);
    if (!key) return turn ? [turn] : [];
    const parts = [...document.querySelectorAll(`[data-entry-key="${CSS.escape(key)}"]`)];
    return parts.length ? parts : [turn];
  };

  const stopControl = () => {
    const button = first(SELECTORS.stop);
    return button?.isConnected && !button.hidden && button.getAttribute('aria-hidden') !== 'true' ? button : null;
  };

  // Tras quitar Stop, Claude Code tarda 0–17 s (mientras gira el Spark) en pintar
  // sus bloques (data-code-text): los revela con una animación palabra a palabra.
  // React guarda dos versiones del mensaje (medido): la animada (`block.code`,
  // `children` del markdown, `value.lastText`), que crece durante segundos, y la
  // recibida (`item.text`, unos 20 niveles arriba), completa en cuanto llega.
  // Del texto recibido se toma el bloque cerrado (```…```) que empieza como el
  // animado: la tool se procesa en cuanto se va Stop y nunca a medias. Sólo
  // existe en el mundo MAIN (donde lee el snapshot por CDP); si no aparece, el
  // bloque cuenta como incompleto y se espera a que se pinte.
  const codigoEnReact = bloque => {
    try {
      const clave = Object.keys(bloque).find(k => k.startsWith('__reactFiber'));
      let animado = null;
      let recibido = null;
      let fiber = clave ? bloque[clave] : null;
      for (let nivel = 0; fiber && nivel < 30; nivel += 1, fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (animado === null && typeof props?.block?.code === 'string') animado = props.block.code;
        if (typeof props?.item?.text === 'string' && props.item.text.includes('```')) { recibido = props.item.text; break; }
      }
      if (animado === null || recibido === null) return null;
      const cerrados = [...recibido.matchAll(/(?:^|\n)[ \t]*```[^\n]*\n([\s\S]*?)\n[ \t]*```/g)].map(m => m[1]);
      const inicio = animado.trimEnd();
      const candidatos = cerrados.filter(c => c.startsWith(inicio));
      if (candidatos.length === 1) return candidatos[0];
      if (candidatos.length > 1) {
        const parte = bloque.closest('[data-entry-key]');
        const orden = parte ? [...parte.querySelectorAll('.epitaxy-codeblock')].indexOf(bloque) : -1;
        if (orden >= 0 && cerrados[orden]?.startsWith(inicio)) return cerrados[orden];
      }
    } catch (_) {}
    return null;
  };

  const sendControl = () => {
    const button = first(SELECTORS.send);
    if (!button || !button.isConnected || button.disabled) return null;
    if (button.getAttribute('aria-hidden') === 'true' || button.hidden) return null;
    return button;
  };

  // El bloque de código de un mensaje NO tiene el texto en ningún nodo: el
  // visor (epitaxy-diff) lo pinta con un custom element propio y guarda el
  // contenido crudo en el atributo data-code-text. Sin leer ese atributo,
  // un mensaje que es solo un bloque de código se lee vacío. No hay pista de
  // lenguaje en el DOM, así que se envuelve siempre como ```json: el
  // contrato de Aurora (validar.js) sólo ejecuta lo que además parsea como
  // {"tool":...}; todo lo demás queda descartado más abajo sin efecto.
  const leerNodo = nodo => {
    if (!nodo) return '';
    if (nodo.nodeType === Node.TEXT_NODE) return nodo.textContent || '';
    if (nodo.nodeType !== Node.ELEMENT_NODE) return '';
    const tag = nodo.tagName.toLowerCase();
    if (tag === 'button' || tag === 'script' || tag === 'style' || nodo.getAttribute('aria-hidden') === 'true') return '';
    if (nodo.classList.contains('epitaxy-codeblock') && !nodo.querySelector('[data-code-text]')) {
      const codigo = codigoEnReact(nodo);
      if (codigo !== null) return '\n\n```json\n' + codigo + '\n```\n\n';
    }
    if (nodo.hasAttribute('data-code-text')) {
      return '\n\n```json\n' + (nodo.getAttribute('data-code-text') || '') + '\n```\n\n';
    }
    let out = '';
    for (const hijo of nodo.childNodes) out += leerNodo(hijo);
    return out;
  };

  const readAssistant = turn => turnParts(turn).map(leerNodo).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();

  const observe = Object.freeze({
    getInput: () => first(SELECTORS.input),
    getSendControl: sendControl,
    getStopControl: stopControl,
    getLatestAssistant: () => assistantTurns().at(-1) || null,
    getAssistantTurns: assistantTurns,
    getUserTurns: userArticles,
    getUserTurnCount: () => userArticles().length,
    getNewUserTurnIds: baseline => userArticles().map(turnId).filter(id => id && !baseline?.has(id)),
    findAssistantAfterUserIds(ids, turns = assistantTurns()) {
      const usuarios = userArticles().filter(node => ids?.includes(turnId(node)));
      const usuario = usuarios.at(-1);
      return usuario
        ? turns.filter(turn => usuario.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) || null
        : null;
    },
    getTextNode: turn => turn,
    getTurnParts: turnParts,
    readAssistant,
    readInputText: (input = first(SELECTORS.input)) => String(input?.innerText ?? input?.textContent ?? '').trim(),
    hasAttachments: () => all(SELECTORS.attachmentPreview).length > 0,
    getTurnId: turnId,
    isGenerating: () => Boolean(stopControl()),
    // Al quitarse Stop el turno puede seguir vacío o con el bloque de código
    // aún sin data-code-text; darlo por completo ahí cierra el ciclo sin tool.
    isComplete: turn => Boolean(turn?.isConnected)
      && Boolean(readAssistant(turn))
      && turnParts(turn).every(part => [...part.querySelectorAll('.epitaxy-codeblock')]
        .every(block => block.querySelector('[data-code-text]') || codigoEnReact(block) !== null)),
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    getGeneratedImages: () => [], getGeneratedImageSources: () => [], isGeneratedImagePending: () => false,
  });

  const clickBtn = b => {
    const f = globalThis.__auroraRelayV2?.utils?.clickKeepingFocus;
    if (f) f(b); else b.click();
  };

  const seleccionarTodoDentroDe = el => {
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return true;
    } catch (_) { return false; }
  };

  const act = Object.freeze({
    insertText(input, text) {
      if (!input) return false;
      const preserveFocus = Number.isInteger(window.__auroraPreserveFocus) && window.__auroraPreserveFocus > 0;
      if (!preserveFocus) input.focus();
      // La entrega de fondo (Reprocesar, el ciclo automático) corre con
      // preserveFocus=true a propósito, para no robarle el foco real al
      // usuario mientras la pestaña está atrás. execCommand('selectAll') opera
      // sobre lo que esté enfocado en ese momento -- si no es el composer,
      // selecciona TODA la página (visible en pantalla como si el usuario
      // hubiera hecho Ctrl+A) y el insertText subsiguiente no llega a ningún
      // lado, dejando la entrega colgada para siempre sin error. Seleccionar
      // el contenido vía Range, en vez de depender del foco real del DOM,
      // deja la selección acotada al composer pase lo que pase con el foco.
      seleccionarTodoDentroDe(input);
      let inserted = document.execCommand('insertText', false, text);
      if (!inserted || !input.innerText?.trim()) {
        if (!preserveFocus) input.focus();
        seleccionarTodoDentroDe(input);
        inserted = document.execCommand('insertText', false, text);
      }
      return inserted && !!input.innerText?.trim();
    },
    submit(input = observe.getInput()) {
      const button = sendControl();
      if (button) { clickBtn(button); return true; }
      return globalThis.__auroraRelayV2?.utils?.dispatchEnter(input) || false;
    },
    stopGeneration() {
      const button = stopControl();
      if (!button || button.disabled) return false;
      clickBtn(button);
      return true;
    },
    async attachFiles(payload) {
      const utils = globalThis.__auroraRelayV2?.utils;
      const files = await utils.normalizeAttachments(payload);
      if (!files.length) return true;
      const input = first(SELECTORS.fileInput);
      if (!input) return false;
      const before = all(SELECTORS.attachmentPreview).length;
      const transfer = new DataTransfer();
      files.forEach(file => transfer.items.add(file));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const accepted = await utils.waitFor(() => all(SELECTORS.attachmentPreview).length > before, { timeoutMs: 10000 });
      if (!accepted) return false;
      const uploading = () => all(SELECTORS.attachmentPreview).some(preview =>
        preview.querySelector?.('[role="progressbar"], [class*="spinner" i], [class*="loading" i], [class*="progress" i]'));
      const ready = await utils.waitFor(() => !uploading(), { timeoutMs: 20000 });
      return ready && all(SELECTORS.attachmentPreview).length > before && !uploading();
    },
  });

  const adapter = Object.freeze({
    id: 'claude-code', version: 1,
    // Sesiones de Claude Code: mismo hostname que el chat clásico, DOM
    // totalmente distinto. relay-claude.js excluye explícitamente /code/*
    // para que nunca compitan por la misma página.
    matches: loc => /(^|\.)claude\.ai$/i.test(loc.hostname) && /^\/code(\/|$)/.test(loc.pathname),
    capabilities: Object.freeze({ text: true, images: true, files: true, newChat: false, streaming: true }),
    policies: Object.freeze({
      authoritativeStop: false,
      stopConfirmsSubmit: true,
      maxSubmitAttempts: 1,
      anchorAfterUser: true,
      sequentialAttachments: false,
      inputSettleMs: 80,
    }),
    observe, act,
  });
  globalThis.__auroraRelayV2?.registerProvider(adapter);
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'auroraRelayProviderIsolated' : 'auroraRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.auroraRelayProvider = JSON.stringify({ id: adapter.id, version: adapter.version, capabilities: adapter.capabilities });
})();
