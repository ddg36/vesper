const CATEGORY_PRIORITY = Object.freeze({
  resume: 12,
  tab: 11,
  command: 10,
  module: 9,
  shortcut: 8,
  launcher: 8,
  bookmark: 7,
  recent: 6,
  capability: 5,
  topSite: 4,
  web: 1,
});

function text(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function lower(value) {
  return text(value).toLocaleLowerCase('es');
}

function safeHost(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); }
  catch (_) { return text(url); }
}

function tokens(value) {
  return lower(value).split(/[^\p{L}\p{N}._:/-]+/u).filter(Boolean);
}

function candidateFields(item) {
  return [item.title, item.detail, item.id, ...(item.keywords || [])].map(lower).filter(Boolean);
}

export function scoreUniversalResult(item, rawQuery) {
  const query = lower(rawQuery);
  if (!query) return 0;
  const queryTokens = tokens(query);
  const fields = candidateFields(item);
  let score = 0;

  for (const field of fields) {
    if (field === query) score = Math.max(score, 180);
    else if (field.startsWith(query)) score = Math.max(score, 125);
    else if (field.includes(query)) score = Math.max(score, 78);

    if (queryTokens.length > 1) {
      const matched = queryTokens.filter(token => field.includes(token)).length;
      if (matched === queryTokens.length) score = Math.max(score, 68 + matched * 7);
    }
  }

  if (!score) return 0;
  if (item.active) score += 16;
  score += CATEGORY_PRIORITY[item.category] || 0;
  const age = Date.now() - Number(item.updatedAt || 0);
  if (age >= 0 && age < 3_600_000) score += 8;
  else if (age >= 0 && age < 86_400_000) score += 4;
  return score;
}

function result(definition) {
  return Object.freeze({
    id: text(definition.id),
    category: text(definition.category || 'other'),
    title: text(definition.title),
    detail: text(definition.detail),
    icon: text(definition.icon || 'search'),
    badge: text(definition.badge),
    keywords: Object.freeze((definition.keywords || []).map(text).filter(Boolean)),
    active: Boolean(definition.active),
    updatedAt: Number(definition.updatedAt || 0),
    action: definition.action || null,
  });
}

export function buildUniversalSearchIndex({ modules = [], commands = [], browser = {}, personal = {}, resumeItems = [], capabilities = [] } = {}) {
  const rows = [];

  for (const item of resumeItems || []) rows.push(result({
    id: `resume:${item.id}`,
    category: 'resume',
    title: item.title,
    detail: item.detail || 'Continuar',
    icon: item.icon || (item.moduleId === 'agent' ? 'brain' : 'history'),
    badge: 'Continuar',
    updatedAt: item.updatedAt,
    keywords: [item.moduleId, item.status],
    action: { type: 'continuity.open', risk: 'read', label: `Continuar ${item.title}`, payload: { item } },
  }));

  for (const item of browser.tabs || []) rows.push(result({
    id: `tab:${item.id}`,
    category: 'tab',
    title: item.title || safeHost(item.url),
    detail: safeHost(item.url),
    icon: 'globe',
    badge: item.active ? 'Tab activa' : 'Tab',
    active: item.active,
    keywords: [item.url, safeHost(item.url)],
    action: { type: 'browser.focus-tab', risk: 'read', label: `Ir a ${item.title || item.url}`, payload: { tabId: item.id, url: item.url } },
  }));

  for (const command of commands || []) rows.push(result({
    id: `command:${command.id}`,
    category: 'command',
    title: command.title,
    detail: command.description || command.group || 'Comando Aurora',
    icon: command.icon || 'command',
    badge: command.shortcut || 'Comando',
    keywords: [command.id, command.group, ...(command.aliases || []), ...(command.keywords || [])],
    action: { type: 'command.execute', risk: 'read', label: command.title, payload: { commandId: command.id } },
  }));

  for (const module of modules || []) rows.push(result({
    id: `module:${module.id}`,
    category: 'module',
    title: module.title,
    detail: module.metadata?.detail || 'Módulo de Home',
    icon: module.icon || 'grid',
    badge: 'Home',
    keywords: [module.id],
    action: { type: 'module.open', risk: 'read', label: `Abrir ${module.title}`, payload: { moduleId: module.id } },
  }));

  for (const item of personal.shortcuts || []) rows.push(result({
    id: `shortcut:${item.id}`,
    category: 'shortcut',
    title: item.label || safeHost(item.url),
    detail: safeHost(item.url),
    icon: 'globe',
    badge: 'Acceso',
    keywords: [item.url],
    action: { type: 'url.open', risk: 'read', label: `Abrir ${item.label || item.url}`, payload: { url: item.url } },
  }));

  for (const item of personal.launchers || []) rows.push(result({
    id: `launcher:${item.id}`,
    category: 'launcher',
    title: item.name || item.id,
    detail: item.description || (item.running ? 'Proceso local activo' : item.target || item.script || 'Launcher local'),
    icon: 'terminal',
    badge: item.running ? 'Activo' : 'Launchpad',
    keywords: [item.id, item.script, item.target, item.url],
    active: item.running,
    action: { type: 'module.open', risk: 'read', label: `Ver ${item.name || item.id} en Launchpad`, payload: { moduleId: 'launchpad' } },
  }));

  for (const item of browser.bookmarks || []) rows.push(result({
    id: `bookmark:${item.id}`,
    category: 'bookmark',
    title: item.title || safeHost(item.url),
    detail: safeHost(item.url),
    icon: 'globe',
    badge: 'Bookmark',
    keywords: [item.url],
    action: { type: 'url.open', risk: 'read', label: `Abrir ${item.title || item.url}`, payload: { url: item.url } },
  }));

  for (const item of browser.recentlyClosed || []) rows.push(result({
    id: `recent:${item.sessionId}`,
    category: 'recent',
    title: item.title || safeHost(item.url),
    detail: safeHost(item.url),
    icon: 'history',
    badge: 'Cerrada',
    keywords: [item.url],
    action: item.sessionId
      ? { type: 'browser.restore-session', risk: 'read', label: `Restaurar ${item.title || item.url}`, payload: { sessionId: item.sessionId } }
      : { type: 'url.open', risk: 'read', label: `Abrir ${item.title || item.url}`, payload: { url: item.url } },
  }));

  for (const capability of capabilities || []) rows.push(result({
    id: `capability:${capability.id}`,
    category: 'capability',
    title: capability.title,
    detail: capability.detail || capability.id,
    icon: capability.kind === 'runtime' ? 'terminal' : capability.kind === 'browser' ? 'globe' : capability.kind === 'workspace' ? 'folder' : 'toolkit',
    badge: capability.origin,
    keywords: [capability.id, capability.kind, capability.origin, capability.status, capability.metadata?.command, capability.metadata?.path],
    action: capability.actions?.find?.(item => item.primary)?.type
      ? { type: 'capability.invoke', risk: capability.actions.find(item => item.primary).risk, label: capability.actions.find(item => item.primary).label, capabilityId: capability.id, actionId: capability.actions.find(item => item.primary).id }
      : { type: 'notice', risk: 'read', label: capability.title, payload: { message: `${capability.title}: ${capability.detail || capability.status}` } },
  }));

  for (const item of browser.topSites || []) rows.push(result({
    id: `top:${item.url}`,
    category: 'topSite',
    title: item.title || safeHost(item.url),
    detail: safeHost(item.url),
    icon: 'globe',
    badge: 'Frecuente',
    keywords: [item.url],
    action: { type: 'url.open', risk: 'read', label: `Abrir ${item.title || item.url}`, payload: { url: item.url } },
  }));

  const seen = new Set();
  return rows.filter(item => item.id && item.title && !seen.has(item.id) && seen.add(item.id));
}

export function searchUniversal(index = [], rawQuery = '', { limit = 9 } = {}) {
  const query = text(rawQuery).replace(/^>/, '').trim();
  if (!query) return [];
  return (index || [])
    .map(item => ({ item, score: scoreUniversalResult(item, query) }))
    .filter(entry => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.item.updatedAt - a.item.updatedAt || a.item.title.localeCompare(b.item.title))
    .slice(0, Math.max(1, Number(limit) || 9))
    .map(entry => Object.freeze({ ...entry.item, score: entry.score }));
}

export function directNavigationResult(rawQuery) {
  const raw = text(rawQuery);
  if (!raw || raw.startsWith('>')) return null;
  const looksLikeUrl = /^(https?:\/\/|localhost(?::\d+)?(?:\/|$)|127\.0\.0\.1(?::\d+)?(?:\/|$)|(?:[\w-]+\.)+[a-z]{2,}(?:\/|$))/i.test(raw);
  if (!looksLikeUrl) return null;
  let url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (/^(localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(raw)) url = `http://${raw}`;
  return result({
    id: `navigate:${url}`,
    category: 'web',
    title: `Abrir ${raw}`,
    detail: url,
    icon: 'globe',
    badge: 'URL',
    keywords: [raw, url],
    action: { type: 'url.open', risk: 'read', label: `Abrir ${raw}`, payload: { url } },
  });
}
