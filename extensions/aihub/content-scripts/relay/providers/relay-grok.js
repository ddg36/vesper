(() => {
  'use strict';

  const SELECTORS = Object.freeze({
    assistant: ['[data-testid="assistant-message"]'],
    user: ['[data-testid="user-message"]'],
    input: ['[data-testid="chat-input"] div[contenteditable="true"]'],
    send: ['[data-testid="chat-submit"]'],
    stop: ['button[aria-label="Stop model response"]'],
    text: ['.response-content-markdown'],
    fileInput: ['input[type="file"]'],
    attachmentPreview: ['[data-testid^="asset-"]'],
  });

  const first = (selectors, root = document) => selectors.map(s => root.querySelector(s)).find(Boolean) || null;
  const all = (selectors, root = document) => [...root.querySelectorAll(selectors.join(','))];
  const stopControl = (root = document) => {
    const button = first(SELECTORS.stop, root);
    return button?.isConnected && !button.hidden && button.getAttribute('aria-hidden') !== 'true' ? button : null;
  };
  const turnId = turn => turn?.closest?.('[id^="response-"]')?.id || '';
  const bestTextNode = turn => {
    const nodes = [...(turn?.querySelectorAll?.(SELECTORS.text.join(',')) || [])];
    const roots = nodes.filter(node => !nodes.some(other => other !== node && other.contains?.(node)));
    return roots.length === 1 ? roots[0] : (turn || null);
  };
  const GROK_LANG_LABELS = new Set([
    'python', 'javascript', 'typescript', 'go', 'golang', 'rust', 'json',
    'bash', 'shell', 'sh', 'java', 'c++', 'c#', 'c', 'html', 'css', 'sql',
    'ruby', 'php', 'kotlin', 'swift', 'plaintext', 'text', 'yaml', 'markdown',
  ]);
  const grokLangLabel = preEl => {
    const header = preEl.closest('[data-testid="code-block"]')?.querySelector('span');
    const texto = (header?.textContent || '').trim().toLowerCase();
    if (GROK_LANG_LABELS.has(texto)) return texto === 'golang' ? 'go' : texto;
    return '';
  };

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
      const raw = (domToMarkdown ? domToMarkdown(node, { detectLang: grokLangLabel }) : (node?.innerText || '')).trim();
      return raw.replace(/\n([A-Za-z][\w+#-]*)\n+```([\w+#-]+)\b/g,
        (whole, label, fenceLang) => label.toLowerCase() === fenceLang.toLowerCase() ? '\n```' + fenceLang : whole);
    },
    getTurnId: turnId,
    isGenerating: () => Boolean(stopControl()),
    isComplete: () => false,
    getConversationKey: () => location.pathname,
    getConversationTitle: () => document.title,
    isNewConversationReady(snapshot) {
      const count = all(SELECTORS.assistant).length;
      const routeClean = !/^\/c\//.test(location.pathname);
      return Boolean(observe.getInput() && !stopControl() && (count === 0 || count < (snapshot?.beforeCount || 0)) && (routeClean || location.href !== snapshot?.beforeUrl));
    },
    getGeneratedImages: () => [], getGeneratedImageSources: () => [], isGeneratedImagePending: () => false,
    detectCodeLang: grokLangLabel,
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
        preview.querySelector?.('[role="progressbar"], [class*="spinner" i], [class*="loading" i], [class*="progress" i]'));
      const ready = await utils.waitFor(() => !uploading(), { timeoutMs: 20000 });
      if (!ready) return false;
      return all(SELECTORS.attachmentPreview).length > before && !uploading();
    },
    startNewConversation: () => { location.assign('/'); return true; },
  });

  const adapter = Object.freeze({
    id: 'grok', version: 4,
    matches: loc => /(^|\.)grok\.com$/i.test(loc.hostname),
    capabilities: Object.freeze({ text: true, images: true, files: true, newChat: true, streaming: true }),
    codeBlock: Object.freeze({ readers: Object.freeze([
      Object.freeze({ kind: 'selector', selector: '[data-testid="code-block"] pre code, [data-testid="code-block"] pre, pre code, pre' }),
    ]) }),
    policies: Object.freeze({ authoritativeStop: true, maxSubmitAttempts: 1, anchorAfterUser: true, sequentialAttachments: false }),
    observe, act,
  });
  globalThis.__vesperRelayV2?.registerProvider(adapter);
  document.documentElement.dataset[typeof chrome !== 'undefined' && chrome.runtime ? 'vesperRelayProviderIsolated' : 'vesperRelayProviderMain'] = `${adapter.id}@${adapter.version}`;
  document.documentElement.dataset.vesperRelayProvider = JSON.stringify({ id: adapter.id, version: adapter.version, capabilities: adapter.capabilities });
})();
