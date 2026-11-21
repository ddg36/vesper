'use strict';

// NAVIGATOR-AURORA — carril del shell.
//
// El navegador multi-panel de Aurora dibuja slots vacíos en su UI y la
// extensión monta los <iframe> reales encima (ver #nav-layer en
// aurora-bridge.js), igual que llmcloud/ai-chat. Para poder embeber CUALQUIER
// URL (no sólo los 13 dominios de IA que ya cubre rules.json) hay que quitar
// X-Frame-Options y Content-Security-Policy de esas respuestas sub_frame.
//
// No se toca rules.json (allowlist estática global): acá se usan reglas de
// SESIÓN acotadas por tabIds, sólo a la pestaña donde vive el navegador. Al
// cerrar la pestaña o quedar sin ninguna armada, la regla se retira y el
// resto del navegador vuelve a tener su CSP intacto.

(() => {
  const RULE_ID = 9001;
  const armed = new Set();
  let rebuildChain = Promise.resolve();

  function rebuild() {
    rebuildChain = rebuildChain.then(async () => {
      const addRules = armed.size ? [{
        id: RULE_ID,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          responseHeaders: [
            { header: 'x-frame-options', operation: 'remove' },
            { header: 'frame-options', operation: 'remove' },
            { header: 'content-security-policy', operation: 'remove' },
            { header: 'content-security-policy-report-only', operation: 'remove' },
          ],
        },
        condition: { resourceTypes: ['sub_frame'], tabIds: [...armed] },
      }] : [];
      try {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE_ID], addRules });
      } catch (error) {
        console.warn('[navigator] updateSessionRules falló', error?.message || error);
      }
    }).catch(() => {});
    return rebuildChain;
  }

  function arm(tabId) {
    if (!Number.isInteger(tabId) || armed.has(tabId)) return false;
    armed.add(tabId);
    rebuild();
    return true;
  }

  function disarm(tabId) {
    forgetTab(tabId);
    if (!armed.delete(tabId)) return false;
    rebuild();
    return true;
  }

  // --- rastreo de URL real por panel ------------------------------------
  //
  // Un <iframe> cross-origin no deja leer su location desde el shell (SOP), así
  // que la barra de URL quedaba congelada al hacer clic en enlaces dentro de
  // ChatGPT/YouTube. webNavigation SÍ ve cada commit. Falta mapear frameId ->
  // paneId: el shell avisa "navegué el panel X a la URL Y" (AURORA_NAV_EXPECT)
  // y acá se ata el frameId del primer commit que matchee esa URL. Commits
  // posteriores en ese frameId (clics, history SPA) ya se enrutan al panel.
  const bound = new Map();    // `${tabId}:${frameId}` -> paneId
  const expects = new Map();  // tabId -> [{ paneId, url, at }]

  const sinHash = u => String(u || '').replace(/#.*$/, '');

  function forgetTab(tabId) {
    expects.delete(tabId);
    for (const key of [...bound.keys()]) {
      if (key.startsWith(`${tabId}:`)) bound.delete(key);
    }
  }

  function handleNav(details) {
    const { tabId, frameId, url } = details;
    if (!armed.has(tabId) || !frameId || !url || url === 'about:blank') return;
    const key = `${tabId}:${frameId}`;
    let paneId = bound.get(key);
    if (!paneId) {
      const cola = expects.get(tabId) || [];
      const i = cola.findIndex(e => Date.now() - e.at < 8000 && sinHash(e.url) === sinHash(url));
      if (i < 0) return;
      paneId = cola[i].paneId;
      cola.splice(i, 1);
      bound.set(key, paneId);
    }
    chrome.tabs.sendMessage(tabId, { type: 'AURORA_NAV_FRAME_URL', paneId, url }).catch(() => {});
  }

  for (const evento of ['onCommitted', 'onHistoryStateUpdated', 'onReferenceFragmentUpdated']) {
    try { chrome.webNavigation[evento].addListener(handleNav); } catch (_) {}
  }

  chrome.tabs.onRemoved.addListener(disarm);

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === 'AURORA_NAV_TAB_ARM') {
      const tabId = sender?.tab?.id;
      const ok = arm(tabId);
      sendResponse({ ok: ok || armed.has(tabId), tabId: Number.isInteger(tabId) ? tabId : null });
      return false;
    }
    if (msg?.type === 'AURORA_NAV_TAB_DISARM') {
      disarm(sender?.tab?.id);
      sendResponse({ ok: true });
      return false;
    }
    if (msg?.type === 'AURORA_NAV_EXPECT') {
      const tabId = sender?.tab?.id;
      if (Number.isInteger(tabId) && msg.paneId && msg.url) {
        const cola = expects.get(tabId) || [];
        cola.push({ paneId: String(msg.paneId), url: String(msg.url), at: Date.now() });
        expects.set(tabId, cola.filter(e => Date.now() - e.at < 10000).slice(-24));
      }
      return false;
    }
    if (msg?.type === 'AURORA_NAV_FORGET') {
      const tabId = sender?.tab?.id;
      if (Number.isInteger(tabId) && msg.paneId) {
        for (const [key, pane] of [...bound]) {
          if (key.startsWith(`${tabId}:`) && pane === String(msg.paneId)) bound.delete(key);
        }
      }
      return false;
    }
    return undefined;
  });

  // Las reglas de sesión sobreviven a un restart del service worker pero
  // `armed` se reinicia vacío. Una regla RULE_ID huérfana seguiría quitando el
  // CSP de sub_frames de pestañas que ya no son el navegador: se limpia al
  // arrancar y cada pestaña viva la re-arma en su próximo sync de panes.
  chrome.declarativeNetRequest.getSessionRules().then(rules => {
    if (rules.some(rule => rule.id === RULE_ID)) {
      chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [RULE_ID] }).catch(() => {});
    }
  }).catch(() => {});
})();
