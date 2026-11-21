export const HOME_COMMAND_TYPES = Object.freeze({
  MODULE_OPEN: 'MODULE_OPEN',
  MODULE_OPEN_TAB: 'MODULE_OPEN_TAB',
  MODULE_NEW_INSTANCE: 'MODULE_NEW_INSTANCE',
  MODULE_DUPLICATE_INSTANCE: 'MODULE_DUPLICATE_INSTANCE',
  MODULE_CLOSE_INSTANCE: 'MODULE_CLOSE_INSTANCE',
  SEARCH_RESULT_OPEN: 'SEARCH_RESULT_OPEN',
  CHAT_CREATE: 'CHAT_CREATE',
  AGENT_START: 'AGENT_START',
  REMINDER_CREATE: 'REMINDER_CREATE',
  LAUNCHPAD_EXECUTE: 'LAUNCHPAD_EXECUTE',
});

export function createCommandBus({ historyLimit = 100 } = {}) {
  const handlers = new Map();
  const listeners = new Set();
  const history = [];
  let seq = 0;

  const record = event => {
    history.push(event);
    if (history.length > Math.max(0, historyLimit)) history.splice(0, history.length - historyLimit);
    for (const listener of [...listeners]) {
      try { listener(event); } catch (error) { console.error('[Aurora Home] CommandBus listener failed', error); }
    }
  };

  const api = Object.freeze({
    on(type, handler) {
      const key = String(type || '').trim();
      if (!key || typeof handler !== 'function') return () => {};
      const group = handlers.get(key) || new Set();
      group.add(handler);
      handlers.set(key, group);
      return () => {
        group.delete(handler);
        if (!group.size) handlers.delete(key);
      };
    },

    async emit(type, payload = {}, meta = {}) {
      const key = String(type || '').trim();
      if (!key) throw new TypeError('CommandBus type requerido');
      const event = Object.freeze({
        id: `home-event-${Date.now()}-${++seq}`,
        type: key,
        payload,
        meta: { ...(meta || {}) },
        timestamp: Date.now(),
      });
      record(event);
      const group = [...(handlers.get(key) || [])];
      const results = [];
      for (const handler of group) results.push(await handler(event.payload, event));
      return results;
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    history(limit = historyLimit) {
      const count = Math.max(0, Number(limit) || 0);
      return history.slice(count ? -count : 0).map(event => ({ ...event, meta: { ...event.meta } }));
    },
  });

  return api;
}

export const homeCommandBus = createCommandBus();
