'use strict';

const SUNO_RE = /^https:\/\/(?:www\.)?suno\.com\//i;
const LABS_ORIGINS = Object.freeze([
  'http://127.0.0.1:7779',
  'http://localhost:7779'
]);
const MENU_RELOAD = 'suno_fix_reload';
const MENU_REINJECT = 'suno_fix_reinject';
let preferredLabsOrigin = LABS_ORIGINS[0];

async function labsFetch(path, init = {}) {
  const route = String(path || '').startsWith('/') ? String(path) : `/${String(path || '')}`;
  const origins = [preferredLabsOrigin, ...LABS_ORIGINS.filter(origin => origin !== preferredLabsOrigin)];
  let lastError = null;
  for (const origin of origins) {
    try {
      const response = await fetch(`${origin}${route}`, init);
      preferredLabsOrigin = origin;
      return response;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError || new Error('Aurora no está disponible en el puerto 7779.');
}

async function relaySignal(message) {
  const action = String(message?.action || '');
  const headers = { 'Content-Type': 'application/json' };
  let response;

  if (action === 'offer') {
    response = await labsFetch('/labs/suno/rtc/offer', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        producer: 'suno-fix',
        sessionId: message.sessionId,
        description: message.description
      })
    });
  } else if (action === 'get_answer') {
    response = await labsFetch(`/labs/suno/rtc/answer/${encodeURIComponent(String(message.sessionId || ''))}`);
  } else if (action === 'get_control') {
    response = await labsFetch('/labs/suno/control', { cache: 'no-store' });
  } else if (action === 'get_receiver') {
    response = await labsFetch('/labs/suno/receiver', { cache: 'no-store' });
  } else if (action === 'source') {
    response = await labsFetch('/labs/suno/source', {
      method: 'POST',
      headers,
      body: JSON.stringify({ producer: 'suno-fix', ...(message.source || {}) })
    });
  } else {
    return { ok: false, error: `Acción de transporte desconocida: ${action}` };
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: payload?.detail || payload?.error || `Aurora Labs respondió ${response.status}`
    };
  }
  return payload;
}

async function injectIntoTab(tabId) {
  if (!Number.isInteger(tabId)) return false;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['safe-capture.js']
    });
    return true;
  } catch (error) {
    console.debug('[Suno Fix] no se pudo iniciar la captura segura:', error?.message || error);
    return false;
  }
}

async function injectIntoOpenSunoTabs() {
  const tabs = await chrome.tabs.query({ url: ['https://suno.com/*', 'https://www.suno.com/*'] });
  await Promise.all(tabs.map(tab => injectIntoTab(tab.id)));
}

function rebuildMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_REINJECT,
      title: '🎧 Reconectar Suno → Aurora Labs',
      contexts: ['action']
    });
    chrome.contextMenus.create({
      id: MENU_RELOAD,
      title: '🔄 Recargar Suno Fix',
      contexts: ['action']
    });
  });
}

rebuildMenus();

chrome.runtime.onInstalled.addListener(() => {
  rebuildMenus();
});

chrome.runtime.onStartup.addListener(() => {});

chrome.action.onClicked.addListener(tab => {
  if (tab?.id && SUNO_RE.test(String(tab.url || ''))) {
    void injectIntoTab(tab.id);
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_RELOAD) {
    chrome.runtime.reload();
    return;
  }
  if (info.menuItemId === MENU_REINJECT && tab?.id) {
    void injectIntoTab(tab.id);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'SUNO_FIX_RTC_SIGNAL') return;
  relaySignal(message)
    .then(async result => {
      if (message.action === 'source' && sender.tab?.id) {
        const active = Boolean(message.source?.streamAvailable);
        await chrome.action.setBadgeText({ tabId: sender.tab.id, text: active ? 'LAB' : '' }).catch(() => {});
      }
      sendResponse(result);
    })
    .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
  return true;
});
