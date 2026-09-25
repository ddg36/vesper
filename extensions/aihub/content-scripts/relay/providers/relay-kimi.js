(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    assistant: ['.segment-assistant'],
    user: ['.segment-user'],
    input: ['.chat-input-editor[contenteditable="true"]', '.chat-input-editor[role="textbox"]'],
    send: ['.send-button-container'],
    stop: ['.send-button-container.stop'],
    answer: ['.segment-container .markdown-container', '.segment-container .markdown'],
    thinking: ['.toolcall-container.thinking-container', '[class*="reasoning-container" i]'],
    thinkingContent: ['.thinking-container .toolcall-content-text', '.thinking-container .toolcall-content'],
    completionAction: ['.segment-assistant-actions'],
    attachmentPreview: ['[class*="file-card" i]', '[class*="attachment" i]'],
  });

  const first = (selectors, root = document) => selectors.map(selector => {
    try { return root.querySelector(selector); } catch (_) { return null; }
  }).find(Boolean) || null;
  const all = (selectors, root = document) => {
    const out = [];
    for (const selector of selectors) {
      try { out.push(...root.querySelectorAll(selector)); } catch (_) {}
    }
    return [...new Set(out)];
  };
  const outermost = nodes => nodes.filter(node =>
    !nodes.some(other => other !== node && other.contains?.(node)));
  const visible = node => Boolean(node && node.isConnected !== false && !node.hidden
    && node.getAttribute?.('aria-hidden') !== 'true'
    && (typeof node.getClientRects !== 'function' || node.getClientRects().length));

  // Kimi conserva editores históricos dentro de mensajes ya enviados. Elegir
  // querySelector() a secas puede escribir en el turno viejo en lugar del
  // compositor real. El compositor vivo es visible y no pertenece a un turno.
  const composer = () => {
    const candidates = all(SELECTORS.input).filter(node =>
      visible(node) && !node.closest?.('.segment-user,.segment-assistant,.chat-content-item'));
    return candidates.at(-1) || all(SELECTORS.input).filter(visible).at(-1) || null;
  };
  const stopControl = () => all(SELECTORS.stop).filter(visible).at(-1) || null;
  const sendControl = () => all(SELECTORS.send).filter(node => visible(node)
    && !node.classList.contains('disabled') && !node.classList.contains('stop')
    && node.getAttribute?.('aria-disabled') !== 'true').at(-1) || null;
  const turnId = turn => turn?.closest?.('.chat-content-item')?.getAttribute('data-archer-id') || '';

  const thinkingRoots = turn => {
    const content = outermost(all(SELECTORS.thinkingContent, turn));
    return content.length ? content : outermost(all(SELECTORS.thinking, turn));
  };
  const answerRoots = turn => outermost(all(SELECTORS.answer, turn).filter(node =>
    !node.closest?.(SELECTORS.thinking.join(','))));
  const bestTextNode = turn => answerRoots(turn).at(-1) || thinkingRoots(turn).at(-1) || null;
  const renderRoots = (nodes, utils) => nodes.map(node => utils?.domToMarkdown
    ? utils.domToMarkdown(node)
    : (node?.innerText || node?.textContent || '')).map(text => String(text || '').trim())
    .filter(Boolean).join('\n\n').trim();

  const TOOL_EN_TEXTO = /\{\s*"tool"\s*:/;
  const ES_FEEDBACK_VESPER = /\[tool:[a-z_]+\s+(OK|ERROR)/i;
  const extraerObjetosTool = texto => {
    const source = String(texto || '');
    const objects = [];
    for (let inicio = 0; inicio < source.length;) {
      const relative = source.slice(inicio).search(TOOL_EN_TEXTO);
      if (relative < 0) break;
      const start = inicio + relative;
      let profundidad = 0, enCadena = false, escapado = false, found = '';
      for (let i = start; i < source.length; i++) {
        const c = source[i];
        if (escapado) { escapado = false; continue; }
        if (c === '\\') { escapado = true; continue; }
        if (c === '"') { enCadena = !enCadena; continue; }
        if (enCadena) continue;
        if (c === '{') profundidad++;
        else if (c === '}' && --profundidad === 0) {
          const raw = source.slice(start, i + 1);
          // CAPA 2: contrato unico en vez de JSON.parse crudo.
          const utils = globalThis.__vesperRelayV2?.utils;
          const ok = utils?.objetoEsTool ? utils.objetoEsTool(raw) : (() => {
            try { const v = JSON.parse(raw); return v && typeof v === 'object' && typeof v.tool === 'string'; } catch (_) { return false; }
          })();
          if (ok) found = raw;
          inicio = i + 1;
          break;
        }
      }
      if (found) objects.push(found);
      if (inicio <= start) inicio = start + 1;
    }
    return objects;
  };
  const conToolRescatada = (turn, texto) => {
    if (!turn || /```json\s*\{[\s\S]*?"tool"\s*:[\s\S]*?\}\s*```\s*$/i.test(texto)) return texto;
    const raw = turn.textContent || '';
    if (!TOOL_EN_TEXTO.test(raw) || ES_FEEDBACK_VESPER.test(raw)) return texto;
    const tool = extraerObjetosTool(raw).at(-1) || '';
    if (!tool) return texto;
    const clean = String(texto || '').replace(tool, '').replace(/```json\s*```/gi, '')
      .replace(/\[thinking\]\s*\[\/thinking\]/g, '').trim();
    return `${clean}\n\n\`\`\`json\n${tool}\n\`\`\``.trim();
  };

  // Al colapsar el razonamiento Kimi puede desmontar su contenido. Se conserva
  // por turno para que el último frame no borre el thinking ya transmitido.
  const thinkingByTurn = new WeakMap();

  const observe = Object.freeze({
    getInput: composer,
    getSendControl: sendControl,
    getStopControl: stopControl,
    getLatestAssistant: () => all(SELECTORS.assistant).at(-1) || null,
    getAssistantTurns: () => all(SELECTORS.assistant),
    getUserTurns: () => all(SELECTORS.user),
    getUserTurnCount: () => all(SELECTORS.user).length,
    getNewUserTurnIds: baseline => all(SELECTORS.user).map(node => turnId(node))
      .filter(id => id && !baseline?.has(id)),
    findAssistantAfterUserIds(ids, turns = all(SELECTORS.assistant)) {
      const user = all(SELECTORS.user).filter(node => ids?.includes(turnId(node))).at(-1);
      return user ? turns.filter(turn =>
        user.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) || null : null;
    },
    getTextNode: bestTextNode,
    readAssistant: turn => {
      const utils = globalThis.__vesperRelayV2?.utils;
      const streamedThinking = renderRoots(thinkingRoots(turn), utils)
        .replace(/^Thinking\s*/i, '').trim();
      if (streamedThinking && turn) thinkingByTurn.set(turn, streamedThinking);
      const thinking = streamedThinking || (turn ? thinkingByTurn.get(turn) : '') || '';
      const answer = renderRoots(answerRoots(turn), utils).replace(
        /\n?([A-Za-z][\w+#-]*)\s+Copy\s*\n+```([\w+#-]+)\b/g,
        (whole, label, fenceLang) => label.toLowerCase() === fenceLang.toLowerCase()
          ? '\n```' + fenceLang : whole).trim();
      const visibleText = [
        thinking ? `[thinking]\n${thinking}\n[/thinking]` : '',
        answer,
      ].filter(Boolean).join('\n\n').trim();
      return conToolRescatada(turn, visibleText);
    },
    getTurnId: turnId,
    isGenerating: () => Boolean(stopControl()),
    isComplete: turn => Boolean(turn && first(SELECTORS.completionAction, turn)),
    watchGenerationCompletion(onComplete, targetRef) {
      if (typeof MutationObserver !== 'function' || typeof onComplete !== 'function') return null;
      let disposed = false;
      const getTarget = typeof targetRef === 'function'
        ? targetRef : () => targetRef || observe.getLatestAssistant();
      const check = () => {
        if (disposed || observe.isGenerating()) return;
        const target = getTarget();
        if (!target || target.isConnected === false || !observe.isComplete(target)
          || !observe.readAssistant(target).trim()) return;
        disposed = true;
        observer.disconnect();
        onComplete({ kind: 'kimi-actions-ready' });
      };
      const observer = new MutationObserver(check);
      observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      queueMicrotask(check);
      return () => { disposed = true; observer.disconnect(); };
    },
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    isNewConversationReady(snapshot) {
      const count = all(SELECTORS.assistant).length;
      const routeClean = !/^\/chat\//.test(location.pathname);
      return Boolean(composer() && !stopControl() && (count === 0 || count < (snapshot?.beforeCount || 0))
        && (routeClean || location.href !== snapshot?.beforeUrl));
    },
    readInputText: (input = composer()) => String(input?.innerText ?? input?.textContent ?? '').trim(),
    getTextAttachmentCount: () => 0,
    getGeneratedImages: () => [], getGeneratedImageSources: () => [], isGeneratedImagePending: () => false,
  });

  // Devuelve el foco al usuario si el sitio re-enfoca su composer al enviar
  // (ver relay-utils.clickKeepingFocus / deml/cdp-tools/03_enviador.py).
  const clickBtn = b => {
    const f = globalThis.__vesperRelayV2?.utils?.clickKeepingFocus;
    if (f) f(b); else b.click();
  };

  const act = Object.freeze({
    async insertText(input, text) {
      if (!input || input !== composer()) return false;
      const value = String(text ?? '');
      const preserveFocus = Number.isInteger(window.__vesperPreserveFocus) && window.__vesperPreserveFocus > 0;
      const selectContents = collapse => {
        if (!preserveFocus) input.focus();
        // Lexical colapsa una selección Range que envuelve su raíz y termina
        // agregando al final. selectAll, con el editor enfocado, sí crea la
        // selección controlada que Lexical reemplaza de forma atómica.
        // selectAll es scope documento: sólo es seguro con el composer
        // realmente enfocado. En entrega de fondo (preserveFocus) o si el foco
        // se lo llevó otro campo — p. ej. el attach-message de Vesper —,
        // seleccionar por Range acotado al composer evita escribir la tool en
        // el campo equivocado.
        if (!collapse && current().length && !preserveFocus && document.activeElement === input) {
          document.execCommand?.('selectAll', false, null);
          return;
        }
        const range = document.createRange();
        range.selectNodeContents(input);
        range.collapse(Boolean(collapse));
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      };
      const semantic = raw => String(raw ?? '').replace(/\r\n?/g, '\n');
      const current = () => semantic(input.innerText ?? input.textContent ?? '');

      const lexical = input.__lexicalEditor;
      if (lexical?.getEditorState && lexical?.parseEditorState && lexical?.setEditorState) {
        try {
          const state = lexical.getEditorState().toJSON();
          const paragraph = state.root.children.find(node => node.type === 'paragraph') || {
            children: [], direction: 'ltr', format: '', indent: 0,
            type: 'paragraph', version: 1, textFormat: 0,
          };
          const textNode = paragraph.children.find(node => node.type === 'text') || {
            detail: 0, format: 0, mode: 'normal', style: '', type: 'text', version: 1,
          };
          const next = {
            root: {
              ...state.root,
              children: [{
                ...paragraph,
                children: value ? [{ ...textNode, text: value }] : [],
              }],
            },
          };
          lexical.setEditorState(lexical.parseEditorState(JSON.stringify(next)), { tag: 'vesper-relay' });
          if (value ? current() === semantic(value) : !current().trim()) return true;
        } catch (_) {}
      }

      // Kimi usa Lexical. execCommand ya emite su propio evento input y el DOM
      // puede reflejarlo una microtarea después. Repetir insertText y además
      // despachar otro InputEvent duplicaba/triplicaba el resultado, haciendo
      // que el escritor lo confundiera con una edición humana y no pulsara Send.
      selectContents(false);
      const command = value ? 'insertText' : 'delete';
      const inserted = Boolean(document.execCommand?.(command, false, value || null));
      if (!inserted) return false;

      const waitFor = globalThis.__vesperRelayV2?.utils?.waitFor;
      if (typeof waitFor === 'function') {
        await waitFor(() => value ? current() === semantic(value) : !current().trim(), { timeoutMs: 600 });
      } else {
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      return value ? current() === semantic(value) : !current().trim();
    },
    submit(input = composer()) {
      if (!input || input !== composer()) return false;
      if (!(input.innerText || '').trim()) return true;
      const button = sendControl();
      if (button) { clickBtn(button); return true; }
      return globalThis.__vesperRelayV2?.utils?.dispatchEnter(input) || false;
    },
    stopGeneration() {
      const button = stopControl();
      if (!button) return false;
      clickBtn(button); return true;
    },
    startNewConversation: () => { location.assign('/'); return true; },
  });

  const adapter = Object.freeze({
    id: 'kimi', version: 6,
    matches: loc => /(^|\.)(kimi\.com|kimi\.ai|kimi\.moonshot\.cn)$/i.test(loc.hostname),
    capabilities: Object.freeze({ text: true, images: false, files: false, newChat: true, streaming: true }),
    codeBlock: Object.freeze({ readers: Object.freeze([
      Object.freeze({ kind: 'selector', selector: 'pre code, pre' }),
    ]) }),
    policies: Object.freeze({
      authoritativeStop: false,
      requireCompletionMarker: true,
      completionMarkerTimeoutMs: 3000,
      completionSettleMs: 450,
      finIdleMs: 2500,
      domReadThrottleMs: 80,
      maxSubmitAttempts: 1,
      anchorAfterUser: true,
      sequentialAttachments: false,
    }),
    observe, act,
  });
  globalThis.__vesperRelayV2?.registerProvider(adapter);
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime
    ? 'vesperRelayProviderIsolated' : 'vesperRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.vesperRelayProvider = JSON.stringify({
    id: adapter.id, version: adapter.version, capabilities: adapter.capabilities,
  });
})();
