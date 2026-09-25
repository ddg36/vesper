(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    assistant: ['.chat-response-message'],
    user: ['.chat-user-message'],
    input: [
      'textarea.message-input-textarea',
      'textarea[placeholder*="Ask Qwen" i]',
      'textarea[aria-label*="Ask Qwen" i]',
    ],
    // Confirmado en vivo (2026-09-03): el composer expone Send por aria-label
    // y durante generación el mismo control cambia semánticamente a Stop.
    send: ['button[aria-label="Send" i]:not([disabled])', 'button.send-button:not([disabled])'],
    stop: ['button[aria-label*="Stop" i]', 'button[aria-label*="Cancel" i]', 'button.stop-button', '.chat-prompt-send-button button[class*="stop" i]'],
    // Qwen mounts onboarding/status content inside response-message-content too.
    // Only phase-answer represents the assistant answer; the broad selector used
    // to leak transient UI such as "Tell me what you need / Skip" into Vesper.
    text: ['.response-message-content.phase-answer', '.qwen-markdown'],
    thinking: ['.response-message-content[class*="phase-think" i]', '.response-message-content[class*="phase-reason" i]', '[class*="thinking-content" i]:not([class*="status-card" i])', '[class*="reasoning-content" i]'],
    // Empty/hidden footer and copy-button shells can exist before generation ends.
    // The accessible Copy action is mounted only for a completed answer.
    completionAction: ['[role="button"][aria-label="Copy" i]'],
    // Confirmed live (2026-09-17): Qwen uses a hidden input#filesUpload for
    // uploads and renders attached images inside .vision-item-container.
    // After upload completes, Qwen clears input.files but keeps the preview.
    fileInput: ['input#filesUpload[type="file"]', 'input[type="file"][aria-label*="Upload" i]'],
    attachmentPreview: ['.vision-item-container', '.file-card-list .vision-item-content'],
  });

  const QWEN_BACKEND_BUSY = /high demand|please try again later|server (?:is )?busy|too many requests|rate.?limit|alta demanda|int[ée]ntalo de nuevo m[áa]s tarde/i;
  const QWEN_RETRY_LABEL = /^(?:retry|try again|reintentar|intentar de nuevo)$/i;
  // Qwen ha usado Monaco y también bloques Markdown/DOM según el renderer.
  // El contrato declara ambos: CDP/Vigilia no deben conocer selectores Qwen.
  const QWEN_CODE_BLOCK = Object.freeze({ readers: Object.freeze([
    Object.freeze({ kind: 'monaco' }),
    Object.freeze({ kind: 'codemirror' }),
    Object.freeze({ kind: 'selector', selector: 'pre code, pre' }),
  ]) });

  const first = (selectors, root = document) => selectors.map(s => root.querySelector(s)).find(Boolean) || null;
  const all = selectors => [...document.querySelectorAll(selectors.join(','))];
  const visible = node => {
    if (!node || node.isConnected === false || node.hidden) return false;
    if (node.getAttribute?.('aria-hidden') === 'true') return false;
    if (typeof node.getClientRects === 'function' && node.getClientRects().length === 0) return false;
    return true;
  };
  const normalizedText = node => String(node?.innerText || node?.textContent || '').replace(/\s+/g, ' ').trim();
  const providerErrorState = () => {
    const buttons = [...document.querySelectorAll('button,[role="button"]')].filter(visible)
      .filter(button => QWEN_RETRY_LABEL.test(String(
        button.getAttribute?.('aria-label') || button.textContent || '',
      ).trim()));
    for (let i = buttons.length - 1; i >= 0; i -= 1) {
      const button = buttons[i];
      let scope = button;
      for (let hops = 0; scope && hops < 8; hops += 1, scope = scope.parentElement) {
        const text = normalizedText(scope);
        if (!QWEN_BACKEND_BUSY.test(text)) continue;
        const turn = scope.closest?.('.chat-response-message') || scope;
        const id = `${turn.getAttribute?.('data-message-id') || turn.id || ''}\u0000${text.slice(-180)}`;
        return { button, scope: turn, text, id };
      }
    }
    const candidates = [...document.querySelectorAll('[role="alert"],[class*="error" i],[class*="warning" i]')]
      .filter(visible);
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const scope = candidates[i];
      const text = normalizedText(scope);
      if (!QWEN_BACKEND_BUSY.test(text)) continue;
      const turn = scope.closest?.('.chat-response-message') || scope;
      const id = `${turn.getAttribute?.('data-message-id') || turn.id || ''}\u0000${text.slice(-180)}`;
      return { button: null, scope: turn, text, id };
    }
    return null;
  };

  const codeBlockText = root => {
    const utils = globalThis.__vesperRelayV2?.utils;
    return utils?.readConfiguredCodeBlock?.(root, QWEN_CODE_BLOCK)
      ?? utils?.readMonacoText?.(root)
      ?? null;
  };

  const rootsFor = (selectors, turn) => {
    const nodes = [...(turn?.querySelectorAll?.(selectors.join(',')) || [])];
    return nodes.filter(node => !nodes.some(other => other !== node && other.contains?.(node)));
  };

  // Qwen puede renderizar tool calls como texto plano o dentro de widgets que
  // codeBlockText no captura. Esta lógica rescata el JSON del turno crudo y lo
  // envuelve en fence ```json si falta, igual que el relay de DeepSeek.
  const TOOL_EN_TEXTO = /\{\s*"tool"\s*:/;
  const ES_FEEDBACK_VESPER = /\[tool:[a-z_]+\s+(OK|ERROR)/i;
  function extraerObjetoTool(texto) {
    const inicio = String(texto || '').search(TOOL_EN_TEXTO);
    if (inicio < 0) return '';
    let profundidad = 0, enCadena = false, escapado = false;
    for (let i = inicio; i < texto.length; i++) {
      const c = texto[i];
      if (escapado) { escapado = false; continue; }
      if (c === '\\') { escapado = true; continue; }
      if (c === '"') { enCadena = !enCadena; continue; }
      if (enCadena) continue;
      if (c === '{') profundidad++;
      else if (c === '}' && --profundidad === 0) {
        const bruto = texto.slice(inicio, i + 1);
        // CAPA 2: la validez la decide el contrato unico, no un JSON.parse crudo
        // (que fallaba con multilinea). objetoEsTool cubre la carrera de arranque.
        const utils = globalThis.__vesperRelayV2?.utils;
        if (utils?.objetoEsTool ? utils.objetoEsTool(bruto) : (() => {
          try { const v = JSON.parse(bruto); return v && typeof v === 'object' && typeof v.tool === 'string'; } catch (_) { return false; }
        })()) return bruto;
        return '';
      }
    }
    return '';
  }
  const conToolRescatada = (turn, texto) => {
    if (!turn || /```json\s*\{[\s\S]*?"tool"\s*:[\s\S]*?\}\s*```\s*$/i.test(texto)) return texto;
    const visibleSinThinking = String(texto || '')
      .replace(/\[thinking\][\s\S]*?\[\/thinking\]/gi, '')
      .trim();
    if (extraerObjetoTool(visibleSinThinking)) return texto;
    // Busca en el texto crudo del turno excluyendo thinking
    const thinkingNodes = rootsFor(SELECTORS.thinking, turn);
    const clon = turn.cloneNode(true);
    thinkingNodes.forEach(orig => {
      const idx = [...turn.querySelectorAll('*')].indexOf(orig);
      if (idx >= 0) {
        const cloned = clon.querySelectorAll('*')[idx];
        if (cloned) cloned.remove();
      }
    });
    const crudo = clon.textContent || '';
    if (!TOOL_EN_TEXTO.test(crudo) || ES_FEEDBACK_VESPER.test(crudo)) return texto;
    const tool = extraerObjetoTool(crudo);
    if (!tool) return texto;
    const limpio = String(texto || '').replace(tool, '').replace(/```json\s*```/gi, '')
      .replace(/\[thinking\]\s*\[\/thinking\]/g, '').trim();
    return `${limpio}\n\n\`\`\`json\n${tool}\n\`\`\``.trim();
  };

  const renderRoots = (nodes, utils) => nodes.map(node => (utils?.domToMarkdown
    ? utils.domToMarkdown(node)
    : (node?.innerText || node?.textContent || ''))).map(text => String(text || '').trim())
    .filter(Boolean).join('\n\n').trim();

  const bestTextNode = turn => {
    const roots = rootsFor(SELECTORS.text, turn);
    return roots.at(-1) || null;
  };

  let internalSentBump = 0;
  // Qwen removes phase-thinking from the turn once it changes to
  // "Thinking completed". Keep the streamed reasoning tied to the DOM turn so
  // the final Vesper update does not erase content it already captured.
  const thinkingByTurn = new WeakMap();

  const observe = Object.freeze({
    getInput: () => first(SELECTORS.input),
    getSendControl: () => first(SELECTORS.send),
    getStopControl: () => first(SELECTORS.stop),
    readInputText: (input = observe.getInput()) => String(
      input?.value ?? input?.innerText ?? input?.textContent ?? '',
    ).trim(),
    getLatestAssistant: () => all(SELECTORS.assistant).at(-1) || null,
    getAssistantTurns: () => all(SELECTORS.assistant),
    getUserTurns: () => all(SELECTORS.user),
    getUserTurnCount: () => all(SELECTORS.user).length + internalSentBump,
    getNewUserTurnIds: () => [],
    findAssistantAfterUserIds: () => null,
    getTextNode: bestTextNode,
    readAssistant: turn => {
      const utils = globalThis.__vesperRelayV2?.utils;
      const code = codeBlockText(turn);
      const thinkingRoots = rootsFor(SELECTORS.thinking, turn)
        .filter(node => !/^Thinking(?: completed)?$/i.test((node.innerText || node.textContent || '').trim()));
      const streamedThinking = renderRoots(thinkingRoots, utils);
      if (streamedThinking && turn) thinkingByTurn.set(turn, streamedThinking);
      const thinking = streamedThinking || (turn ? thinkingByTurn.get(turn) : '') || '';
      const answerRoots = rootsFor(SELECTORS.text, turn).filter(node =>
        !thinkingRoots.some(root => root === node || root.contains?.(node) || node.contains?.(root)));
      const answer = renderRoots(answerRoots, utils);
      const visible = [
        thinking ? `[thinking]\n${thinking}\n[/thinking]` : '',
        answer,
      ].filter(Boolean).join('\n\n').trim();
      const conCode = code && !visible.includes(code)
        ? `${visible}\n\n\`\`\`json\n${code}\n\`\`\``.trim()
        : visible;
      return conToolRescatada(turn, conCode);
    },
    getTurnId: turn => turn?.getAttribute?.('data-message-id') || turn?.id || '',
    isGenerating: () => Boolean(first(SELECTORS.stop)),
    isComplete: turn => {
      if (!turn) return false;
      // Señal primaria: botón Copy montado (Qwen lo monta al finalizar)
      if (first(SELECTORS.completionAction, turn)) return true;
      // Fallback: si el turno tiene contenido visible sustancial y ya no hay
      // botón Stop en la página, la generación terminó aunque Copy no aparezca
      // (pasa con tool calls o respuestas cortas donde Qwen no monta toolbar).
      if (!first(SELECTORS.stop)) {
        const texto = observe.readAssistant(turn).trim();
        return texto.length > 10;
      }
      return false;
    },
    watchGenerationCompletion(onComplete, targetRef) {
      if (typeof MutationObserver !== 'function' || typeof onComplete !== 'function') return null;
      let disposed = false;
      let stableSince = 0;
      const STABLE_MS = 800;
      const getTarget = typeof targetRef === 'function'
        ? targetRef
        : () => targetRef || observe.getLatestAssistant();
      const check = () => {
        if (disposed || observe.isGenerating()) { stableSince = 0; return; }
        const target = getTarget();
        if (!target?.isConnected && target?.isConnected !== undefined) return;
        if (!target || !observe.isComplete(target) || !observe.readAssistant(target).trim()) {
          stableSince = 0;
          return;
        }
        // Esperar estabilidad para evitar señales prematuras durante streaming
        if (!stableSince) { stableSince = Date.now(); return; }
        if (Date.now() - stableSince < STABLE_MS) return;
        disposed = true;
        observer.disconnect();
        onComplete({ kind: 'qwen-actions-ready' });
      };
      const observer = new MutationObserver(check);
      observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      queueMicrotask(check);
      return () => { disposed = true; observer.disconnect(); };
    },
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    isNewConversationReady: () => false,
    getGeneratedImages: () => [],
    getGeneratedImageSources: () => [],
    isGeneratedImagePending: () => false,
    getProviderError() {
      const state = providerErrorState();
      if (!state) return null;
      return {
        id: state.id,
        kind: 'backend-busy',
        message: state.text.slice(0, 240),
        retryable: Boolean(state.button),
      };
    },
    retryLastTurn(expected = null) {
      const state = providerErrorState();
      if (!state?.button || !QWEN_BACKEND_BUSY.test(state.text)) return false;
      if (expected?.id && expected.id !== state.id) return false;
      state.button.click();
      return true;
    },
  });

  // Devuelve el foco al usuario si el sitio re-enfoca su composer al enviar
  // (ver relay-utils.clickKeepingFocus / deml/cdp-tools/03_enviador.py).
  const clickBtn = b => {
    const f = globalThis.__vesperRelayV2?.utils?.clickKeepingFocus;
    if (f) f(b); else b.click();
  };

  const act = Object.freeze({
    insertText(input, text) {
      if (!input) return false;
      const value = String(text ?? '');
      if (!(Number.isInteger(window.__vesperPreserveFocus) && window.__vesperPreserveFocus > 0)) input.focus();
      const isTextarea = typeof HTMLTextAreaElement !== 'undefined' && input instanceof HTMLTextAreaElement;
      const isInput = typeof HTMLInputElement !== 'undefined' && input instanceof HTMLInputElement;
      const proto = isTextarea ? HTMLTextAreaElement.prototype
        : isInput ? HTMLInputElement.prototype : null;
      const setter = proto ? Object.getOwnPropertyDescriptor(proto, 'value')?.set : null;
      if (setter) setter.call(input, value);
      else if ('value' in input) input.value = value;
      else return false;
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      const persisted = observe.readInputText(input).replace(/\r\n?/g, '\n');
      return persisted === value.replace(/\r\n?/g, '\n').trim();
    },
    submit(input = observe.getInput()) {
      const value = observe.readInputText(input);
      if (!value) return true;
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
      const button = observe.getSendControl();
      if (!button) return false;
      // No deduplicar por valor: CDP reintenta sólo si Qwen retuvo exactamente
      // el mismo feedback y no apareció Stop/turno nuevo. Bloquear un segundo
      // click aquí dejaba la tool clavada en el composer para siempre.
      clickBtn(button);
      internalSentBump += 1;
      return true;
    },
    stopGeneration() {
      const button = observe.getStopControl();
      if (!button) return false;
      clickBtn(button); return true;
    },
    startNewConversation() {
      const semantic = [...document.querySelectorAll('a,button,[role="button"]')].find(node =>
        /^(?:new chat|nuevo chat|nueva conversación)$/i.test(
          String(node.getAttribute?.('aria-label') || node.textContent || '').trim(),
        ));
      if (semantic) { semantic.click(); return true; }
      location.assign('/');
      return true;
    },
    async attachFiles(payload) {
      const utils = globalThis.__vesperRelayV2?.utils;
      if (!utils?.normalizeAttachments) return false;
      const files = await utils.normalizeAttachments(payload);
      if (!files.length) return true;
      const input = first(SELECTORS.fileInput);
      if (!input) return false;
      const before = all(SELECTORS.attachmentPreview).length;
      const transfer = new DataTransfer();
      files.forEach(file => transfer.items.add(file));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new InputEvent('input', { bubbles: true }));
      const accepted = await utils.waitFor?.(
        () => all(SELECTORS.attachmentPreview).length > before,
        { timeoutMs: 15000 },
      );
      if (!accepted) return false;
      const uploading = () => all(SELECTORS.attachmentPreview).some(preview => {
        const img = preview.querySelector?.('img');
        if (!img) return true;
        return img.naturalWidth === 0 && !img.complete;
      });
      const ready = await utils.waitFor?.(() => !uploading(), { timeoutMs: 30000 });
      return all(SELECTORS.attachmentPreview).length > before && !uploading();
    },
  });

  const adapter = Object.freeze({
    id: 'qwen', version: 11,
    matches: loc => /(^|\.)chat\.qwen\.ai$/i.test(loc.hostname),
    capabilities: Object.freeze({ text: true, images: true, files: true, newChat: true, streaming: true }),
    codeBlock: QWEN_CODE_BLOCK,
    policies: Object.freeze({
      // Stop fue capturado en vivo como botón accesible "Stop". Desde ahora es
      // la señal autoritativa de streaming y también confirma un submit nuevo.
      authoritativeStop: true,
      stopConfirmsSubmit: true,
      maxSubmitAttempts: 1,
      retryRetainedComposerOnce: true,
      providerErrorRetry: Object.freeze({
        kinds: Object.freeze(['backend-busy']),
        delaysMs: Object.freeze([5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000]),
        maxAttempts: 8,
        transitionTimeoutMs: 1000,
      }),
      requireCompletionMarker: true,
      completionMarkerTimeoutMs: 3000,
      completionSettleMs: 450,
      finIdleMs: 2500,
      domReadThrottleMs: 80,
      anchorAfterUser: false,
      sequentialAttachments: false,
    }),
    observe, act,
  });

  globalThis.__vesperRelayV2?.registerProvider(adapter);
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'vesperRelayProviderIsolated' : 'vesperRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.vesperRelayProvider = JSON.stringify({ id: adapter.id, version: adapter.version, capabilities: adapter.capabilities });
})();
