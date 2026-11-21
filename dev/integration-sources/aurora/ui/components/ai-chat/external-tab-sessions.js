const PROVIDER_LABELS = Object.freeze({
  chatgpt: 'ChatGPT', openai: 'ChatGPT', deepseek: 'DeepSeek', gemini: 'Gemini',
  claude: 'Claude', grok: 'Grok', kimi: 'Kimi', qwen: 'Qwen', perplexity: 'Perplexity',
  meta: 'Meta AI',
});

const SUPPORTED = new Set(Object.keys(PROVIDER_LABELS));

export function isProviderConversationUrl(providerId, value) {
  const provider = String(providerId || '').toLowerCase() === 'openai'
    ? 'chatgpt' : String(providerId || '').toLowerCase();
  let url;
  try { url = new URL(String(value || '')); } catch (_) { return false; }
  const path = url.pathname.replace(/\/{2,}/g, '/');
  switch (provider) {
    // Estos prefijos son la frontera entre una conversación y la portada del
    // proveedor. En particular chatgpt.com/ NO debe crear una sesión espejo.
    case 'chatgpt': return /^\/c(?:\/|$)/i.test(path);
    case 'deepseek': return /^\/a\/chat(?:\/|$)/i.test(path);
    case 'claude': return /^\/chat(?:\/|$)/i.test(path);
    case 'gemini': return /^\/app(?:\/|$)/i.test(path);
    case 'qwen': return /^\/(?:c|chat)(?:\/|$)/i.test(path);
    case 'perplexity': return /^\/search(?:\/|$)/i.test(path);
    case 'kimi': return /^\/(?:chat|kimiplus)(?:\/|$)/i.test(path);
    case 'meta': return /^\/(?:prompt|c)(?:\/|$)/i.test(path);
    // Grok mantiene su conversación principal en / además de rutas /c/.
    case 'grok': return path === '/' || /^\/c(?:\/|$)/i.test(path);
    default: return false;
  }
}

export function endpointToTabSession(endpoint = {}) {
  const provider = String(endpoint.providerId || '').toLowerCase();
  const tabId = Number(endpoint.tabId);
  if (endpoint.surface !== 'tab' || endpoint.mode !== 'top-level' || Number(endpoint.frameId || 0) !== 0) return null;
  if (!Number.isInteger(tabId) || !SUPPORTED.has(provider) || endpoint.state === 'offline') return null;
  const canonicalProvider = provider === 'openai' ? 'chatgpt' : provider;
  const conversationUrl = String(endpoint.conversationKey || '');
  const isConversation = isProviderConversationUrl(canonicalProvider, conversationUrl);
  // Excepciones a los prefijos estrictos:
  // - Una tab creada desde Aurora se ve mientras el proveedor abre su conversación.
  // - Una tab real de ChatGPT en la portada puede reutilizar la sesión ya
  //   iniciada en el navegador; el iframe Cloud no comparte esas cookies y
  //   pediría login. Permitirla acá deja que AI Chat prefiera la superficie
  //   autenticada. No se copia auth: se opera contra esa tab vía CDP.
  const reuseChatGptHome = canonicalProvider === 'chatgpt'
    && endpoint.source === 'chrome.tabs'
    && String(endpoint.state || '').toLowerCase() !== 'offline';
  if (!isConversation && endpoint.createdByAurora !== true && !reuseChatGptHome) return null;
  const providerLabel = PROVIDER_LABELS[provider] || provider;
  const state = String(endpoint.state || 'idle').toLowerCase();
  const status = ['generating', 'working', 'thinking', 'running'].includes(state)
    ? 'working'
    : ['error', 'blocked', 'discarded', 'frozen'].includes(state) ? 'error' : 'ready';
  return {
    id: `tab:${tabId}`,
    paneId: `tab:${tabId}`,
    tabId,
    endpointId: endpoint.endpointId || `tab:${tabId}:0`,
    provider: canonicalProvider,
    url: conversationUrl,
    title: String(endpoint.pageTitle || '').trim(),
    label: `Tab · ${providerLabel}`,
    status,
    isExternalTab: true,
    pendingConversation: !isConversation,
    allowPresentationToggle: true,
    closable: false,
    lastHeartbeat: Number(endpoint.lastHeartbeat || 0),
  };
}

export function normalizeExternalTabSessions(endpoints = []) {
  const byTab = new Map();
  for (const endpoint of Array.isArray(endpoints) ? endpoints : []) {
    // Las sesiones espejo top-level deben corresponder a tabs que Chrome
    // confirma físicamente en este instante. El registry puede conservar un
    // endpoint viejo durante un rato tras cerrar una tab; usarlo acá crea una
    // sesión fantasma que intenta CDP contra un tabId inexistente.
    if (endpoint?.surface === 'tab' && endpoint?.source !== 'chrome.tabs') continue;
    const session = endpointToTabSession(endpoint);
    if (!session) continue;
    const previous = byTab.get(session.tabId);
    if (!previous || session.lastHeartbeat > previous.lastHeartbeat) byTab.set(session.tabId, session);
  }
  return [...byTab.values()].sort((a, b) => b.lastHeartbeat - a.lastHeartbeat);
}

export function tabSessionTarget(session) {
  if (!session?.isExternalTab || session.tabId == null || !Number.isInteger(Number(session.tabId))) return null;
  return {
    tabId: Number(session.tabId),
    paneId: String(session.paneId || `tab:${session.tabId}`),
    provider: String(session.provider || ''),
    url: String(session.url || ''),
  };
}
