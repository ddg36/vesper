(() => {
  'use strict';

  // Reemplaza chrome.storage.local — las etiquetas manuales que el usuario
  // le pone a un endpoint en el Control Center ahora viven en la base real
  // de Vesper (src/db/routes/endpoint_identidades.py), no en storage del
  // navegador. VESPER/_hdrs ya están definidos en background.js (mismo
  // scope global, se llaman después de que todo terminó de cargar).

  const clean = (value, max) => String(value || '').trim().slice(0, max);
  const CACHE_TTL_MS = 15000;
  let cache = null;
  let cacheAt = 0;
  let loadInflight = null;

  function keyFor(target = {}) {
    const provider = clean(target.providerId, 80);
    const conversation = clean(
      target.conversationKey || target.channelId || target.endpointId,
      500,
    );
    if (!provider || !conversation) return '';
    return `${encodeURIComponent(provider)}::${encodeURIComponent(conversation)}`;
  }

  async function load({ fresh = false } = {}) {
    const now = Date.now();
    if (!fresh && cache && now - cacheAt < CACHE_TTL_MS) return { ...cache };
    if (!fresh && loadInflight) return loadInflight;

    const request = (async () => {
      let stored = null;
      try {
        const r = await fetch(`${VESPER}/db/endpoint-identidades`, { headers: _hdrs() });
        if (r.ok) stored = await r.json();
      } catch (_) {}
      const raw = stored && typeof stored === 'object' ? stored : {};
      const entries = {};
      for (const [key, value] of Object.entries(raw)) {
        if (!value || typeof value !== 'object') continue;
        const label = clean(value.label, 80);
        const role = clean(value.role, 40);
        if (!label && !role) continue;
        entries[key] = { label, role, updatedAt: Number(value.actualizado || 0) * 1000 };
      }
      cache = entries;
      cacheAt = Date.now();
      return { ...entries };
    })();

    if (!fresh) loadInflight = request;
    try {
      return await request;
    } finally {
      if (loadInflight === request) loadInflight = null;
    }
  }

  async function set(target, identity = {}) {
    const key = keyFor(target);
    if (!key) throw new Error('El chat no tiene una identidad lógica estable.');
    const label = clean(identity.label, 80);
    const role = clean(identity.role, 40);
    try {
      const r = await fetch(`${VESPER}/db/endpoint-identidades`, {
        method: 'POST', headers: _hdrs(),
        body: JSON.stringify({ clave: key, label, role }),
      });
      if (r.ok) {
        const next = { ...(cache || {}) };
        if (!label && !role) delete next[key];
        else next[key] = { label, role, updatedAt: Date.now() };
        cache = next;
        cacheAt = Date.now();
      }
    } catch (_) {}
    return { key, label, role };
  }

  async function clear(target) {
    return set(target, { label: '', role: '' });
  }

  function resolve(target = {}, entries = {}) {
    const key = keyFor(target);
    const saved = key ? entries[key] : null;
    const automaticLabel = clean(target.pageTitle, 160)
      || clean(target.providerId, 80)
      || clean(target.endpointId, 160)
      || 'AI endpoint';
    const label = clean(saved?.label, 80) || automaticLabel;
    const role = clean(saved?.role, 40) || null;
    return {
      key: key || null,
      label,
      role,
      automaticLabel,
      customLabel: !!clean(saved?.label, 80),
      customRole: !!clean(saved?.role, 40),
    };
  }

  globalThis.VesperControlIdentities = Object.freeze({
    keyFor, load, set, clear, resolve,
  });
})();
