(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    // Contenedor de turno asistente — data-is-streaming está solo en los
    // turnos del modelo, no en los del usuario.
    assistantContainer: ['[data-is-streaming]'],
    // Texto real de la respuesta dentro del contenedor.
    assistantText: ['.font-claude-response'],
    user: ['[data-testid="user-message"]'],
    input: [
      '[data-testid="chat-input"]',
      'div.tiptap.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][aria-label="Write your prompt to Claude"]',
      'div[contenteditable="true"]',
    ],
    send: [
      'button[aria-label="Send message"]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Enviar" i]',
    ],
    stop: [
      'button[aria-label="Stop response"]',
      'button[aria-label*="Stop" i]',
    ],
    fileInput: ['input[type="file"][data-testid="file-upload"]', 'input[type="file"]'],
    attachmentPreview: ['[data-testid="file-thumbnail"]', '[class*="attachment" i]', '[class*="file-preview" i]'],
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

  const stopControl = (root = document) => {
    const button = first(SELECTORS.stop, root);
    return button?.isConnected && !button.hidden && button.getAttribute('aria-hidden') !== 'true' ? button : null;
  };

  const sendControl = () => {
    const button = first(SELECTORS.send);
    if (!button || !button.isConnected || button.disabled) return null;
    if (button.getAttribute('aria-hidden') === 'true' || button.hidden) return null;
    return button;
  };

  // Los turnos asistente son los contenedores con data-is-streaming.
  // Solo incluimos los que tienen contenido real (descarta placeholders).
  const assistantTurns = () => all(SELECTORS.assistantContainer)
    .filter(el => Boolean((el.innerText || el.textContent || '').trim()));

  // El ID del turno vive en data-index en el contenedor o un ancestro.
  const turnId = turn => turn?.getAttribute?.('data-index')
    || turn?.closest?.('[data-index]')?.getAttribute('data-index')
    || '';

  // El nodo de texto real es .font-claude-response dentro del turno.
  const bestTextNode = turn => {
    if (!turn) return null;
    return first(SELECTORS.assistantText, turn) || turn;
  };

  const observe = Object.freeze({
    getInput: () => first(SELECTORS.input),
    getSendControl: sendControl,
    getStopControl: stopControl,
    getLatestAssistant: () => assistantTurns().at(-1) || null,
    getAssistantTurns: assistantTurns,
    getUserTurns: () => all(SELECTORS.user),
    getUserTurnCount: () => all(SELECTORS.user).length,
    getNewUserTurnIds: baseline => all(SELECTORS.user).map(node => turnId(node)).filter(id => id && !baseline?.has(id)),
    findAssistantAfterUserIds(ids, turns = assistantTurns()) {
      const users = all(SELECTORS.user).filter(node => ids?.includes(turnId(node)));
      const user = users.at(-1);
      return user ? turns.filter(turn => user.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) || null : null;
    },
    getTextNode: bestTextNode,
    readAssistant: turn => {
      const node = bestTextNode(turn);
      const domToMarkdown = globalThis.__auroraRelayV2?.utils?.domToMarkdown;
      const raw = (domToMarkdown ? domToMarkdown(node) : (node?.innerText || '')).trim();
      // Normalizar fence de lenguaje duplicado que Claude a veces emite
      return raw.replace(/^([\w+#-]+)\n+```\1\b/, '```$1');
    },
    readInputText: (input = first(SELECTORS.input)) => {
      if (!input) return '';
      return String(input.innerText ?? input.textContent ?? '').trim();
    },
    hasAttachments: (input = first(SELECTORS.input)) => {
      const composer = input?.closest?.('form') || input?.parentElement;
      if (!composer) return false;
      return Boolean(first(SELECTORS.attachmentPreview, composer));
    },
    getTurnId: turnId,
    isGenerating: () => Boolean(stopControl()),
    isComplete: turn => {
      if (!turn) return false;
      // data-is-streaming="false" confirma que Claude terminó de generar
      const streaming = turn.getAttribute?.('data-is-streaming');
      return streaming === 'false';
    },
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    isNewConversationReady(snapshot) {
      const count = assistantTurns().length;
      const routeClean = /^\/new\/?$/.test(location.pathname);
      return Boolean(
        observe.getInput()
        && !stopControl()
        && (count === 0 || count < (snapshot?.beforeCount || 0))
        && (routeClean || location.href !== snapshot?.beforeUrl),
      );
    },
    getGeneratedImages: () => [], getGeneratedImageSources: () => [], isGeneratedImagePending: () => false,
  });

  // Devuelve el foco al usuario si el sitio re-enfoca su composer al enviar
  // (ver relay-utils.clickKeepingFocus / deml/cdp-tools/03_enviador.py).
  const clickBtn = b => {
    const f = globalThis.__auroraRelayV2?.utils?.clickKeepingFocus;
    if (f) f(b); else b.click();
  };

  const act = Object.freeze({
    insertText(input, text) {
      if (!input) return false;
      // execCommand('selectAll'/'insertText') es scope-documento: escribe en lo
      // que tenga el foco. Hay que enfocar el composer SIEMPRE — incluso en
      // entrega de fondo (preserveFocus). Sin este focus, la entrega por CDP a
      // un pane assistant-cloud fallaba con "el adapter rechazó insertText sin
      // foco". Se captura el foco profundo previo y se restaura al terminar,
      // como hace el adapter de ChatGPT.
      const utils = globalThis.__auroraRelayV2?.utils;
      const activo = () => utils?.activeElementDeep?.() || document.activeElement;
      const focoPrevio = activo();
      const devolverFoco = () => {
        if (focoPrevio && focoPrevio !== input && focoPrevio.isConnected) {
          try { focoPrevio.focus({ preventScroll: true }); } catch (_) { try { focoPrevio.focus(); } catch (_) {} }
        }
      };
      input.focus();
      // Si el sitio no dejó tomar el foco (re-foco propio, guarda del panel),
      // abortar en vez de meter el texto en otro campo (p. ej. attach-message).
      if (activo() !== input) { devolverFoco(); return false; }
      document.execCommand('selectAll', false, null);
      let inserted = document.execCommand('insertText', false, text);
      if (!inserted || !input.innerText?.trim()) {
        input.focus();
        inserted = document.execCommand('insertText', false, text);
      }
      devolverFoco();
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
      if (!ready) return false;
      return all(SELECTORS.attachmentPreview).length > before && !uploading();
    },
    startNewConversation() {
      const semantic = [...document.querySelectorAll('a,button,[role="button"]')].find(node =>
        /^(?:new chat|nuevo chat|nueva conversación)$/i.test(
          String(node.getAttribute?.('aria-label') || node.textContent || '').trim(),
        ));
      if (semantic) { semantic.click(); return true; }
      location.assign('/new');
      return true;
    },
  });

  const adapter = Object.freeze({
    id: 'claude', version: 5,
    // /code/* es Claude Code: DOM completamente distinto, con su propio
    // adapter en relay-claude-code.js. Sin esta exclusión, este matches por
    // hostname se queda con esa página igual y el otro adapter nunca corre.
    matches: loc => /(^|\.)claude\.ai$/i.test(loc.hostname) && !/^\/code(\/|$)/.test(loc.pathname),
    capabilities: Object.freeze({ text: true, images: true, files: true, newChat: true, streaming: true }),
    codeBlock: Object.freeze({ readers: Object.freeze([
      Object.freeze({ kind: 'selector', selector: 'pre code, pre' }),
    ]) }),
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
  
  // Solo escribir el dataset si este provider realmente aplica a la página actual
  if (adapter.matches(location)) {
    document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'auroraRelayProviderIsolated' : 'auroraRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
    document.documentElement.dataset.auroraRelayProvider = JSON.stringify({ id: adapter.id, version: adapter.version, capabilities: adapter.capabilities });
  }
})();
