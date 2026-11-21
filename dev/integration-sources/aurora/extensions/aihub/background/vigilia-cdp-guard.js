(() => {
  'use strict';

  const STORAGE_KEY = 'aurora:vigilia_cdp_consumed_v1';
  const TTL_MS = 24 * 60 * 60 * 1000;
  const MAX_ENTRIES = 500;

  function fingerprint(text) {
    let hash = 5381;
    const value = String(text || '');
    for (let i = 0; i < value.length; i += 1) {
      hash = ((hash * 33) ^ value.charCodeAt(i)) >>> 0;
    }
    return `${hash.toString(36)}-${value.length.toString(36)}`;
  }

  function material(snapshot = {}) {
    return String(snapshot?.hallazgo?.bruto || snapshot?.code || snapshot?.text || '');
  }

  function identity(snapshot = {}) {
    const turnId = String(snapshot.turnId || snapshot.turnCount || '');
    const toolId = String(snapshot.toolId || snapshot.hallazgo?.id || '');
    const contentFingerprint = fingerprint(material(snapshot));
    return {
      turnId,
      toolId,
      contentFingerprint,
      signature: `${turnId}:${toolId}:${contentFingerprint}`,
    };
  }

  function advanced(current, baseline) {
    if (!current || !baseline) return false;
    const knownTurnIds = Array.isArray(baseline.turnIds) ? baseline.turnIds : [];
    if (baseline.captured === true && current.turnId && !baseline.turnId) return true;
    if (current.turnId && knownTurnIds.includes(current.turnId)
        && current.turnId !== baseline.turnId) return false;
    if (current.turnId && baseline.turnId && current.turnId !== baseline.turnId) return true;
    if (current.turnId && baseline.turnId && current.turnId === baseline.turnId
        && current.toolId && baseline.toolId && current.toolId !== baseline.toolId) return true;
    return Boolean(current.contentFingerprint
      && baseline.contentFingerprint
      && current.contentFingerprint !== baseline.contentFingerprint);
  }

  function create({ storage = globalThis.chrome?.storage?.session, now = () => Date.now() } = {}) {
    let entries = new Map();
    let ready = null;
    let queue = Promise.resolve();

    async function ensure() {
      if (!ready) {
        ready = (async () => {
          if (!storage?.get) return;
          try {
            const saved = await storage.get([STORAGE_KEY]);
            const cutoff = now() - TTL_MS;
            entries = new Map((Array.isArray(saved?.[STORAGE_KEY]) ? saved[STORAGE_KEY] : [])
              .filter(item => item?.id && Number(item.at) >= cutoff)
              .map(item => [String(item.id), Number(item.at)]));
          } catch (_) { entries = new Map(); }
        })();
      }
      await ready;
    }

    async function persist() {
      if (!storage?.set) return;
      const value = [...entries.entries()]
        .map(([id, at]) => ({ id, at }))
        .sort((a, b) => b.at - a.at)
        .slice(0, MAX_ENTRIES);
      entries = new Map(value.map(item => [item.id, item.at]));
      await storage.set({ [STORAGE_KEY]: value });
    }

    async function claim(id) {
      const key = String(id || '');
      if (!key) return false;
      let result = false;
      queue = queue.catch(() => {}).then(async () => {
        await ensure();
        const cutoff = now() - TTL_MS;
        const previous = entries.get(key);
        if (previous && previous >= cutoff) return;
        entries.set(key, now());
        await persist();
        result = true;
      });
      await queue;
      return result;
    }

    async function has(id) {
      await ensure();
      const at = entries.get(String(id || ''));
      return Boolean(at && at >= now() - TTL_MS);
    }

    return { claim, has };
  }

  globalThis.AuroraVigiliaCdpGuard = Object.freeze({
    STORAGE_KEY, TTL_MS, MAX_ENTRIES, fingerprint, material, identity, advanced, create,
  });
})();
