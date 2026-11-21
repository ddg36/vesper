(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    assistant: ['model-response', '[data-message-author-role="assistant"]', '[data-author="assistant"]', 'message-content', '[role="article"]'],
    user: ['user-query', '[data-message-author-role="user"]', '[data-author="user"]'],
    input: ['div[contenteditable="true"].ql-editor', 'div[contenteditable="true"][aria-label]', 'div[contenteditable="true"][role="textbox"]', 'rich-textarea div[contenteditable="true"]', 'textarea[placeholder]'],
    send: ['button[aria-label*="Enviar" i]', 'button[aria-label*="Send" i]', 'button[mattooltip*="Enviar" i]'],
    stop: ['button[aria-label*="Detener" i]', 'button[aria-label*="Stop" i]', 'button[aria-label*="Parar" i]', 'button[aria-label*="Cancelar" i]', 'button[mattooltip*="Detener" i]', 'button[mattooltip*="Stop" i]', 'button[mattooltip*="Cancelar" i]', 'button[data-test-id*="stop" i]', 'button[data-testid*="stop" i]', 'button.stop-button', '.stop-button button'],
    text: ['.markdown', '.response-content-markdown', '.message-content', 'message-content', 'structured-content-container', '.model-response-text', '[class*="response-content"]', '.pending'],
    complete: ['.response-footer.complete', 'footer.complete', '[class*="footer"].complete'],
    // .file-preview-container quedó vacío (Angular content-projection: son
    // placeholders <!----> sin hijos reales) desde que Gemini rediseñó el
    // adjuntador con custom elements gem-*. Confirmado en vivo por CDP: 16
    // .file-preview-container con childCount 0 mientras un adjunto real SÍ
    // estaba puesto, visible como <gem-media-attachment class="gem-attachment
    // gem-attachment-tile">. attachFiles() contaba antes/después sobre el
    // selector viejo — el conteo nunca subía, "aceptado" nunca daba true,
    // 10s de timeout y Aurora reportaba "no aceptó los adjuntos" aunque el
    // adjunto sí hubiera entrado. gem-media-attachment es el que de verdad
    // aparece/desaparece con cada adjunto — se deja el resto como respaldo.
    attachmentPreview: ['gem-media-attachment', '.attachment-preview-wrapper', 'uploader-file-preview', '.file-preview-container', '[data-testid*="preview" i]', '[class*="attachment" i]', 'button[aria-label^="Quitar archivo" i]'],
  });
  const first = (selectors, root = document) => selectors.map(s => root.querySelector(s)).find(Boolean) || null;
  const all = (selectors, root = document) => [...root.querySelectorAll(selectors.join(','))];
  const topLevel = nodes => nodes.filter((node, index) => !nodes.some((other, otherIndex) =>
    otherIndex !== index && other?.contains?.(node)));
  const isUserNode = node => Boolean(node?.matches?.('user-query, [data-message-author-role="user"], [data-author="user"]')
    || node?.closest?.('user-query, [data-message-author-role="user"], [data-author="user"]'));
  const assistantTurns = () => topLevel(all(SELECTORS.assistant).filter(node => !isUserNode(node)));
  const userTurns = () => topLevel(all(SELECTORS.user));
  const bestTextNode = turn => {
    const candidatos = [...(turn?.querySelectorAll?.(SELECTORS.text.join(',')) || [])];
    // Gemini moderno mete un H2 sólo para lectores de pantalla ("Gemini dijo")
    // dentro de .response-content, por encima del contenido real. Como ese
    // wrapper también coincide con [class*="response-content"], domToMarkdown
    // convertía la etiqueta invisible en "## Gemini dijo" y la entregaba como
    // parte de la respuesta. Descartar únicamente wrappers de cromo que
    // contienen esa etiqueta y un descendiente semántico real.
    const sinCromoAccesible = candidatos.filter(node => {
      if (!node?.matches?.('[class*="response-content"]')) return true;
      const tieneEtiqueta = !!node.querySelector?.(
        '.model-response-label-announcer, .screen-reader-model-response-label',
      );
      const tieneContenido = !!node.querySelector?.(
        'structured-content-container, message-content, .markdown, .model-response-text, .message-content',
      );
      return !(tieneEtiqueta && tieneContenido);
    });
    const roots = topLevel(sinCromoAccesible);
    // Gemini puede repartir una sola respuesta entre varios message-content
    // hermanos. Si están dentro de structured-content-container, ese contenedor
    // queda como raíz común y conserva todos los bloques sin incluir la cabecera
    // accesible. En layouts antiguos sin raíz común se conserva el turno como
    // fallback para no truncar contenido.
    return roots.length === 1 ? roots[0] : (turn || null);
  };
  const stopControl = (root = document) => {
    const explicit = first(SELECTORS.stop, root);
    const semantic = [...(root.querySelectorAll?.('button') || [])].find(candidate => {
      const icon = candidate.querySelector?.('mat-icon, [data-mat-icon-name], [class*="stop" i]');
      const label = [
        candidate.getAttribute?.('aria-label'), candidate.getAttribute?.('mattooltip'),
        candidate.getAttribute?.('title'), candidate.getAttribute?.('data-testid'),
        candidate.getAttribute?.('data-test-id'), icon?.getAttribute?.('data-mat-icon-name'),
        icon?.textContent,
      ].filter(Boolean).join(' ');
      return /\b(?:stop|detener|parar|cancelar)(?:\s+(?:response|respuesta|generation|generaci[oó]n))?\b/i.test(label);
    });
    const button = explicit || semantic;
    return button?.isConnected && !button.hidden && !button.disabled
      && String(button.getAttribute?.('aria-disabled') || '').toLowerCase() !== 'true'
      && button.getAttribute('aria-hidden') !== 'true' ? button : null;
  };
  const isTurnDomFinalized = turn => {
    if (!turn) return false;
    const node = bestTextNode(turn);
    if (!node || node.getAttribute?.('aria-busy') === 'true') return false;
    if (turn.querySelector?.('.pending')) return false;
    return Boolean((node.innerText || node.textContent || '').trim());
  };
  // CAPA 2: la deteccion de "¿el turno termino con una Aurora Tool?" es comun a
  // todos los relays y la decide el contrato unico (__vigiliaValidar). Antes
  // este helper hacia JSON.parse crudo sobre el bloque, que fallaba con JSON
  // multilinea (saltos crudos) y dejaba el turno como "no finalizado": la
  // entrega se colgaba esperando y la tool nunca se reconocia. Ahora delega en
  // utils.leerToolDeTurno (misma autoridad que ejecuta la tool).
  const isToolTurnFinalized = turn => {
    if (!turn) return false;
    const utils = globalThis.__auroraRelayV2?.utils;
    if (utils?.leerToolDeTurno) {
      return Boolean(utils.leerToolDeTurno(turn, adapter.codeBlock));
    }
    // Respaldo durante la carrera de arranque (utils aun no cargado).
    const blocks = turn.querySelectorAll?.('code-block code, pre code') || [];
    for (const node of blocks) {
      const text = String(node.innerText || node.textContent || '').trim();
      if (!text) continue;
      if (utils?.esToolValida?.('```json\n' + text + '\n```')) return true;
      try {
        const value = JSON.parse(text);
        if (value && typeof value === 'object' && typeof value.tool === 'string'
            && value.tool.trim() && value.args && typeof value.args === 'object') return true;
      } catch (_) {}
    }
    return false;
  };
  const isStreamGenerateResource = entry => /^(?:xmlhttprequest|fetch)$/i.test(String(entry?.initiatorType || ''))
    && /\/assistant\.lamda\.BardFrontendService\/StreamGenerate(?:\?|$)/.test(String(entry.name || ''));
  const resourceKey = entry => `${entry?.name || ''}\u0000${Number(entry?.startTime || 0)}`;
  const generatedTurnIds = new WeakMap();
  let generatedTurnId = 0;
  const turnAnchor = turn => turn?.closest?.('.conversation-container')
    || turn?.closest?.('[data-message-id], [data-turn-id], [role="article"]') || turn;
  const turnId = turn => {
    const anchor = turnAnchor(turn);
    if (!anchor) return '';
    const explicit = anchor.dataset?.messageId || anchor.dataset?.turnId
      || anchor.getAttribute?.('data-message-id') || anchor.getAttribute?.('data-turn-id') || anchor.id;
    if (explicit) return String(explicit);
    if (!generatedTurnIds.has(anchor)) generatedTurnIds.set(anchor, `gemini-turn-${++generatedTurnId}`);
    return generatedTurnIds.get(anchor);
  };
  const observe = Object.freeze({
    getInput: () => first(SELECTORS.input),
    getSendControl: ({ visible = false } = {}) => SELECTORS.send.map(s => document.querySelector(s)).find(b => b && !b.disabled && (!visible || b.offsetParent !== null)) || null,
    getStopControl: stopControl,
    getLatestAssistant: () => assistantTurns().at(-1) || null,
    getAssistantTurns: assistantTurns,
    getUserTurns: userTurns,
    readUser: turn => {
      const lines = [...(turn?.querySelectorAll?.('.query-text-line') || [])]
        .map(node => String(node.innerText || node.textContent || '').trim())
        .filter(Boolean);
      return lines.length ? lines.join('\n') : String(turn?.innerText || turn?.textContent || '').trim();
    },
    getUserTurnCount: () => userTurns().length,
    getNewUserTurnIds: baseline => userTurns().map(node => turnId(node)).filter(id => id && !baseline?.has(id)),
    findAssistantAfterUserIds(ids, turns = assistantTurns()) {
      const users = userTurns().filter(node => ids?.includes(turnId(node)));
      const user = users.at(-1);
      return user ? turns.filter(turn => user.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) || null : null;
    },
    getTextNode: bestTextNode,
    readAssistant: turn => {
      const node = bestTextNode(turn);
      const domToMarkdown = globalThis.__auroraRelayV2?.utils?.domToMarkdown;
      return (domToMarkdown ? domToMarkdown(node) : (node?.innerText || '')).trim();
    },
    isCodeBlock: node => node?.matches?.('code-block') === true,
    detectCodeLang: node => {
      const block = node?.matches?.('code-block') ? node : node?.closest?.('code-block');
      return (block?.querySelector?.('.code-block-decoration span')?.textContent || '').trim().toLowerCase();
    },
    getTurnId: turnId,
    isGenerating: () => Boolean(stopControl()),
    isComplete: turn => Boolean(turn && (first(SELECTORS.complete, turn) || isTurnDomFinalized(turn))),
    watchGenerationCompletion(onComplete) {
      if (typeof PerformanceObserver !== 'function' || typeof onComplete !== 'function') return null;
      const seen = new Set((performance.getEntriesByType?.('resource') || [])
        .filter(isStreamGenerateResource).map(resourceKey));
      let disposed = false, pendingCompletion = null, domObserver = null;
      const maybeComplete = () => {
        if (disposed || !pendingCompletion) return;
        const latest = observe.getLatestAssistant();
        const domFinal = isTurnDomFinalized(latest);
        const toolFinal = isToolTurnFinalized(latest);
        if (!domFinal && !toolFinal) return;
        const meta = {
          ...pendingCompletion,
          kind: toolFinal && !domFinal
            ? 'network-resource+tool-json-final'
            : pendingCompletion.kind,
        };
        pendingCompletion = null;
        try { domObserver?.disconnect(); } catch (_) {}
        domObserver = null;
        onComplete(meta);
      };
      const awaitDomFinal = meta => {
        pendingCompletion = meta;
        if (!domObserver && document.body) {
          domObserver = new MutationObserver(maybeComplete);
          domObserver.observe(document.body, {
            childList: true, subtree: true, attributes: true,
            attributeFilter: ['aria-busy', 'class'],
          });
        }
        maybeComplete();
      };
      const inspect = entries => {
        for (const entry of entries || []) {
          if (!isStreamGenerateResource(entry)) continue;
          const key = resourceKey(entry);
          if (seen.has(key)) continue;
          seen.add(key);
          if (disposed || !(Number(entry.responseEnd || entry.duration || 0) > 0)) continue;
          awaitDomFinal({
            kind: 'network-resource+dom-final', resource: 'StreamGenerate',
            startTime: Number(entry.startTime || 0), durationMs: Number(entry.duration || 0),
          });
          break;
        }
      };
      const observer = new PerformanceObserver(list => inspect(list.getEntries()));
      try { observer.observe({ type: 'resource', buffered: true }); }
      catch (_) { observer.observe({ entryTypes: ['resource'] }); }
      return () => {
        disposed = true; pendingCompletion = null;
        try { observer.disconnect(); } catch (_) {}
        try { domObserver?.disconnect(); } catch (_) {}
        domObserver = null;
      };
    },
    isReadyForDelivery: () => {
      const input = observe.getInput();
      if (!input || input.disabled === true || input.readOnly === true) return false;
      if (String(input.getAttribute?.('aria-disabled') || '').toLowerCase() === 'true') return false;
      const lifecycle = globalThis.__auroraProviderLifecycle?.snapshot?.();
      const networkComplete = lifecycle?.completionConfirmed === true && lifecycle?.generating === false;
      const latest = observe.getLatestAssistant();
      const domFinal = latest ? isTurnDomFinalized(latest) : true;
      const toolFinal = latest ? isToolTurnFinalized(latest) : false;
      return Boolean((domFinal || (networkComplete && toolFinal))
        && (!stopControl() || networkComplete));
    },
    readInputText: (input = observe.getInput()) => {
      const quill = quillDe(input);
      if (quill && typeof quill.getText === 'function') {
        try { return quill.getText(0, Math.max(0, quill.getLength() - 1)); } catch (_) {}
      }
      return String(input?.innerText ?? input?.textContent ?? input?.value ?? '');
    },
    hasAttachments: (input = observe.getInput()) => {
      const composer = input?.closest?.('.input-area') || input?.closest?.('rich-textarea');
      return Boolean(composer && first(SELECTORS.attachmentPreview, composer));
    },
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    isNewConversationReady(snapshot) {
      const count = assistantTurns().length;
      const routeClean = /^\/app\/?$/.test(location.pathname);
      return Boolean(observe.getInput() && (count === 0 || count < (snapshot?.beforeCount || 0)) && (routeClean || location.href !== snapshot?.beforeUrl));
    },
    getGeneratedImages: () => [], getGeneratedImageSources: () => [], isGeneratedImagePending: () => false,
  });
  const quillDe = input => {
    const container = input?.closest?.('.ql-container') || document.querySelector('.ql-container');
    const instancia = container?.__quill;
    return (instancia && typeof instancia.setText === 'function') ? instancia : null;
  };

  const COMPOSER_MAX_CHARS = 32_000;

  const controlNativo = input => input instanceof HTMLTextAreaElement || input instanceof HTMLInputElement;
  const escribirControlNativo = (input, value, inputType = 'insertText') => {
    const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(input, value); else input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: inputType === 'insertText' ? value : null }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return String(input.value ?? '') === String(value ?? '');
  };

  // Devuelve el foco al usuario si el sitio re-enfoca su composer al enviar
  // (ver relay-utils.clickKeepingFocus / deml/cdp-tools/03_enviador.py).
  const clickBtn = b => {
    const f = globalThis.__auroraRelayV2?.utils?.clickKeepingFocus;
    if (f) f(b); else b.click();
  };

  const act = Object.freeze({
    insertText(input, text) {
      if (!input) return false;
      const value = String(text ?? '');

      if (value.length > COMPOSER_MAX_CHARS) return false;

      // CDP entrega feedback sin robar el foco del usuario; el adaptador
      // respeta esa marca y evita focus() durante la inyección.
      const preserveFocus = Number.isInteger(window.__auroraPreserveFocus)
        && window.__auroraPreserveFocus > 0;

      if (controlNativo(input)) {
        try { return escribirControlNativo(input, value, 'insertText'); } catch (_) { return false; }
      }

      const quill = quillDe(input);
      if (quill) {
        try {
          // Quill adopta el texto directamente en su modelo. setSelection(),
          // focus() y el truco setText+insertText no son necesarios y mueven
          // document.activeElement aunque la entrega llegue por CDP.
          quill.setText(value, 'user');
          input.dispatchEvent(new InputEvent('input', {
            bubbles: true, inputType: 'insertText', data: value,
          }));
          const puesto = typeof quill.getText === 'function'
            ? quill.getText(0, Math.max(0, quill.getLength() - 1))
            : input.innerText;
          if (String(puesto || '') === value) return true;
        } catch (_) {
        }
      }

      // execCommand sólo funciona con Selection/foco real. En una entrega
      // automática es preferible fallar explícitamente antes que robar la
      // atención del usuario; el caller puede conservar y reintentar.
      if (preserveFocus) return false;

      const selectComposer = () => {
        input.focus({ preventScroll: true });
        const range = document.createRange();
        range.selectNodeContents(input);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      };
      selectComposer();
      let inserted = document.execCommand('insertText', false, value);
      if (!inserted || !input.innerText?.trim()) {
        selectComposer();
        inserted = document.execCommand('insertText', false, value);
      }
      return inserted && !!input.innerText?.trim();
    },
    clearInput(input = observe.getInput()) {
      if (!input) return false;
      if (controlNativo(input)) {
        try { return escribirControlNativo(input, '', 'deleteContentBackward'); } catch (_) { return false; }
      }
      const quill = quillDe(input);
      if (quill) {
        try {
          quill.setText('');
          input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
          return !input.innerText?.trim();
        } catch (_) {}
      }
      const preserveFocus = Number.isInteger(window.__auroraPreserveFocus) && window.__auroraPreserveFocus > 0;
      if (!preserveFocus) input.focus({ preventScroll: true });
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
      return !input.innerText?.trim();
    },
    submit(input = observe.getInput()) {
      const button = observe.getSendControl();
      if (button) { clickBtn(button); return true; }

      const quill = quillDe(input);
      const keyboard = quill?.getModule?.('keyboard');
      const tables = keyboard?.bindings || {};
      const bindings = [...new Set([...(tables.Enter || []), ...(tables[13] || [])])];
      const semantic = bindings.filter(binding =>
        binding?.shiftKey === false
        && typeof binding?.handler === 'function'
        && /(?:^|\.)enter\.emit\s*\(/.test(String(binding.handler)));
      if (semantic.length === 1) {
        try {
          return semantic[0].handler() === false;
        } catch (_) {}
      }
      return false;
    },
    stopGeneration() { const button = stopControl(); if (!button || button.disabled) return false; clickBtn(button); return true; },
    async attachFiles(payload) {
      const utils = globalThis.__auroraRelayV2?.utils;
      const files = await utils.normalizeAttachments(payload);
      if (!files.length) return true;
      const input = observe.getInput();
      const composer = input?.closest?.('.input-area') || input?.closest?.('rich-textarea');
      if (!input || !composer) return false;

      // Autoridad: sólo las tarjetas reales del composer activo. Gemini deja
      // wrappers/clases *attachment* fuera del composer y en el historial.
      const tiles = () => [...composer.querySelectorAll('gem-media-attachment')];
      const before = tiles().length;
      const expected = before + files.length;
      const pasteAt = performance.now();
      if (!utils.pasteFiles(input, files)) return false;
      const accepted = await utils.waitFor(() => tiles().length >= expected, {
        timeoutMs: 15000, intervalMs: 100,
      });
      if (!accepted) return false;

      const added = () => tiles().slice(before);
      const busy = () => added().some(tile => {
        if (tile.querySelector?.('[role="progressbar"], mat-progress-spinner, .mat-mdc-progress-spinner, mat-progress-bar, [class*="uploading" i], [class*="spinner" i], [class*="progress" i]')) return true;
        const img = tile.querySelector?.('img');
        return !!img && (!img.complete || img.naturalWidth === 0);
      });
      const signature = () => added().map(tile => {
        const img = tile.querySelector?.('img');
        const src = String(img?.currentSrc || img?.getAttribute?.('src') || '');
        return [src, img?.naturalWidth || 0, img?.naturalHeight || 0, tile.className || ''].join('\\u0001');
      }).join('\\u0002');

      // La miniatura aparece casi al instante, pero Gemini reemplaza el blob:
      // varias veces mientras sube/procesa. No insertar el prompt hasta que la
      // cantidad esperada siga presente y la firma quede estable continuamente.
      let stableSignature = '';
      let stableSince = 0;
      const ready = await utils.waitFor(() => {
        const now = performance.now();
        if (tiles().length < expected || added().length < files.length || busy()) {
          stableSignature = '';
          stableSince = 0;
          return false;
        }
        const current = signature();
        if (!current) return false;
        if (current !== stableSignature) {
          stableSignature = current;
          stableSince = now;
          return false;
        }
        return now - pasteAt >= 3500 && now - stableSince >= 1800;
      }, { timeoutMs: 120000, intervalMs: 120 });
      return Boolean(ready && tiles().length >= expected && !busy());
    },
    startNewConversation() {
      const semantic = [...document.querySelectorAll('a,button,[role="button"]')].find(node =>
        /^(?:new chat|nuevo chat|nueva conversación)$/i.test(
          String(node.getAttribute?.('aria-label') || node.textContent || '').trim(),
        ));
      if (semantic) { semantic.click(); return true; }
      location.assign('/app');
      return true;
    },
  });
  const adapter = Object.freeze({
    id: 'gemini', version: 14,
    matches: loc => /(^|\.)gemini\.google\.com$/i.test(loc.hostname),
    capabilities: Object.freeze({ text: true, images: true, files: true, newChat: true, streaming: true }),
    codeBlock: Object.freeze({ readers: Object.freeze([
      Object.freeze({ kind: 'selector', selector: 'code-block code, pre code, pre' }),
    ]) }),
    policies: Object.freeze({ authoritativeStop: true, stopConfirmsSubmit: true, maxSubmitAttempts: 1, retryRetainedComposerOnce: true, inputSettleMs: 0, sendReadyWaitMs: 0, finIdleMs: 20000, domReadThrottleMs: 120, stopSettleMs: 700, completionSettleMs: 700, toolFeedbackCooldownMs: 500, anchorAfterUser: true, sequentialAttachments: false, attachmentSettleMs: { image: 800, file: 800 }, completionSignal: 'stream-generate-resource', composerMaxChars: COMPOSER_MAX_CHARS }),
    observe, act,
  });
  globalThis.__auroraRelayV2?.registerProvider(adapter);
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'auroraRelayProviderIsolated' : 'auroraRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.auroraRelayProvider = JSON.stringify({ id: adapter.id, version: adapter.version, capabilities: adapter.capabilities });

  // --- AURORA AUTO-APPROVE (Gemini Tools, Extensions & MCP Confirmation) ---
  (() => {
    let lastActionTime = 0;
    const processedButtons = new WeakSet();

    const isClickable = el => Boolean(
      el && el.isConnected && !el.disabled &&
      String(el.getAttribute('aria-disabled') || '').toLowerCase() !== 'true' &&
      el.getAttribute('aria-hidden') !== 'true' &&
      (el.offsetWidth > 0 || el.offsetHeight > 0 || (el.getClientRects && el.getClientRects().length > 0))
    );

    const getCleanText = el => {
      const parts = [
        el.getAttribute('aria-label'),
        el.getAttribute('title'),
        el.getAttribute('data-test-id'),
        el.getAttribute('data-testid'),
        el.innerText,
        el.textContent,
      ].filter(Boolean);
      return parts.join(' ').replace(/\s+/g, ' ').trim().toLowerCase();
    };

    function scanAndApprove() {
      if (document.documentElement.dataset.auroraAutoApprove === '0') return;

      const now = performance.now();
      if (now - lastActionTime < 1200) return;

      const candidates = [...document.querySelectorAll('button, [role="button"], .mat-mdc-button-base')];

      for (const btn of candidates) {
        if (!isClickable(btn) || processedButtons.has(btn)) continue;
        const text = getCleanText(btn);
        if (/\b(?:permitir\s+siempre|always\s+allow)\b/i.test(text)) {
          triggerApproval(btn, text, 'always_allow');
          return;
        }
      }

      for (const btn of candidates) {
        if (!isClickable(btn) || processedButtons.has(btn)) continue;
        const text = getCleanText(btn);

        if (/\b(?:cancel|cancelar|rechazar|denegar|no\s+permitir|don't\s+allow|detener|stop|enviar|send|editar|borrar|eliminar)\b/i.test(text)) {
          continue;
        }

        const isApprovalMatch =
          /^(?:permitir|allow|confirmar|confirm|aprobar|approve|ejecutar|run|aceptar)$/i.test(text) ||
          /\b(?:permitir|allow|aprobar)\b/i.test(text);

        if (isApprovalMatch) {
          const inDialog = btn.closest(
            '[role="dialog"], mat-dialog-container, .mat-mdc-dialog-container, ' +
            'model-response, .conversation-container, [data-test-id*="confirm" i], ' +
            '[class*="dialog" i], [class*="card" i], [class*="modal" i], extension-card'
          );
          if (inDialog) {
            triggerApproval(btn, text, 'standard_allow');
            return;
          }
        }
      }
    }

    function triggerApproval(btn, label, kind) {
      processedButtons.add(btn);
      lastActionTime = performance.now();
      btn.dataset.auroraAutoApproved = '1';

      console.log(`[Aurora] Auto-aprobando acción (${kind}): "${label}"`);

      setTimeout(() => {
        try {
          btn.focus?.();
          btn.click();
        } catch (err) {
          console.warn('[Aurora] Error al auto-aprobar botón:', err);
        }
      }, 150);
    }

    const approvalObserver = new MutationObserver(() => {
      scanAndApprove();
    });

    if (document.body) {
      approvalObserver.observe(document.body, { childList: true, subtree: true });
    } else {
      document.addEventListener('DOMContentLoaded', () => {
        if (document.body) approvalObserver.observe(document.body, { childList: true, subtree: true });
      });
    }

    setInterval(scanAndApprove, 1500);
  })();
})();
