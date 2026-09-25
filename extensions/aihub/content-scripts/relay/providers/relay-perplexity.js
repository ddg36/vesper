(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    assistant: ['[id^="markdown-content-"]'],
    user: ['.group\\/title'],
    input: ['#ask-input'],
    send: ['button[aria-label="Submit"]'],
    stop: ['button[aria-label="Stop response (Esc)"]'],
    text: [],
    fileInput: ['input[type="file"]'],
    attachmentPreview: ['[data-testid="file-type-icon"]'],
  });

  const first = (selectors, root = document) => selectors.map(s => root.querySelector(s)).find(Boolean) || null;
  const all = (selectors, root = document) => [...root.querySelectorAll(selectors.join(','))];
  const stopControl = (root = document) => {
    const button = first(SELECTORS.stop, root);
    return button?.isConnected && !button.hidden && button.getAttribute('aria-hidden') !== 'true' ? button : null;
  };
  const turnId = turn => {
    if (!turn) return '';
    if (turn.id?.startsWith('markdown-content-')) return turn.id;
    const closestAssistant = turn.closest?.('[id^="markdown-content-"]');
    if (closestAssistant) return closestAssistant.id;
    const users = all(SELECTORS.user);
    const userNode = turn.closest?.('.group\\/title') || (users.includes(turn) ? turn : null);
    if (!userNode) return '';
    const idx = users.indexOf(userNode);
    return idx >= 0 ? `markdown-content-${idx}` : '';
  };
  const bestTextNode = turn => turn || null;
  const perplexityLangLabel = preEl => (preEl.querySelector('[data-testid="code-language-indicator"]')?.innerText || '').trim().toLowerCase();

  const observe = Object.freeze({
    getInput: () => first(SELECTORS.input),
    getSendControl: () => { const b = first(SELECTORS.send); return b && !b.disabled ? b : null; },
    getStopControl: stopControl,
    getLatestAssistant: () => all(SELECTORS.assistant).at(-1) || null,
    getAssistantTurns: () => all(SELECTORS.assistant),
    getUserTurns: () => all(SELECTORS.user),
    getUserTurnCount: () => all(SELECTORS.user).length,
    getNewUserTurnIds: baseline => all(SELECTORS.user).map(node => turnId(node)).filter(id => id && !baseline?.has(id)),
    findAssistantAfterUserIds(ids, turns = all(SELECTORS.assistant)) {
      const users = all(SELECTORS.user).filter(node => ids?.includes(turnId(node)));
      const user = users.at(-1);
      return user ? turns.filter(turn => user.compareDocumentPosition(turn) & Node.DOCUMENT_POSITION_FOLLOWING).at(-1) || null : null;
    },
    getTextNode: bestTextNode,
    readAssistant: turn => {
      const node = bestTextNode(turn);
      const domToMarkdown = globalThis.__vesperRelayV2?.utils?.domToMarkdown;
      return (domToMarkdown ? domToMarkdown(node, { detectLang: perplexityLangLabel }) : (node?.innerText || '')).trim();
    },
    getTurnId: turnId,
    isGenerating: () => Boolean(stopControl()),
    isComplete: () => false,
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    isNewConversationReady(snapshot) {
      const count = all(SELECTORS.assistant).length;
      const routeClean = /^\/(search\/new\/[^/]+)?$/.test(location.pathname) || location.pathname === '/';
      return Boolean(observe.getInput() && !stopControl() && (count === 0 || count < (snapshot?.beforeCount || 0)) && (routeClean || location.href !== snapshot?.beforeUrl));
    },
    getGeneratedImages: () => [], getGeneratedImageSources: () => [], isGeneratedImagePending: () => false,
    detectCodeLang: perplexityLangLabel,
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
      const preserveFocus = Number.isInteger(window.__vesperPreserveFocus) && window.__vesperPreserveFocus > 0;
      const placeCursorEnd = () => {
        if (!preserveFocus) input.focus();
        const range = document.createRange();
        range.selectNodeContents(input);
        range.collapse(false);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      };
      placeCursorEnd();
      let inserted = document.execCommand('insertText', false, text);
      if (!inserted || !input.innerText?.trim()) {
        placeCursorEnd();
        inserted = document.execCommand('insertText', false, text);
      }
      return inserted && !!input.innerText?.trim();
    },
    submit(input = observe.getInput()) {
      const button = observe.getSendControl();
      if (button) { clickBtn(button); return true; }
      return globalThis.__vesperRelayV2?.utils?.dispatchEnter(input) || false;
    },
    stopGeneration() { const button = stopControl(); if (!button || button.disabled) return false; clickBtn(button); return true; },
    async attachFiles(payload) {
      const utils = globalThis.__vesperRelayV2?.utils;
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
        preview.closest('[class*="upload" i]')?.querySelector('[role="progressbar"], [class*="spinner" i], [class*="loading" i], [class*="progress" i]'));
      const ready = await utils.waitFor(() => !uploading(), { timeoutMs: 20000 });
      if (!ready) return false;
      return all(SELECTORS.attachmentPreview).length > before && !uploading();
    },
    startNewConversation: () => { location.assign('/'); return true; },
  });

  const adapter = Object.freeze({
    id: 'perplexity', version: 3,
    matches: loc => /(^|\.)perplexity\.ai$/i.test(loc.hostname),
    capabilities: Object.freeze({ text: true, images: false, files: false, newChat: true, streaming: true }),
    codeBlock: Object.freeze({ readers: Object.freeze([
      Object.freeze({ kind: 'selector', selector: 'pre code, pre' }),
    ]) }),
    policies: Object.freeze({ authoritativeStop: true, maxSubmitAttempts: 1, anchorAfterUser: true, sequentialAttachments: false }),
    observe, act,
  });
  globalThis.__vesperRelayV2?.registerProvider(adapter);
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'vesperRelayProviderIsolated' : 'vesperRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.vesperRelayProvider = JSON.stringify({ id: adapter.id, version: adapter.version, capabilities: adapter.capabilities });
})();
