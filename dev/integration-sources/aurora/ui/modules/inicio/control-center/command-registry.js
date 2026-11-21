const COMMAND_ID_RE = /^[a-z][a-z0-9.-]{1,95}$/;

function freezeArray(value) {
  return Object.freeze(Array.isArray(value) ? [...new Set(value.map(item => String(item || '').trim()).filter(Boolean))] : []);
}

function normalizeCommand(definition) {
  if (!definition || typeof definition !== 'object') throw new TypeError('HomeCommand debe ser un objeto');
  const id = String(definition.id || '').trim();
  if (!COMMAND_ID_RE.test(id)) throw new TypeError(`HomeCommand id inválido: ${id || '(vacío)'}`);
  const title = String(definition.title || definition.label || '').trim();
  if (!title) throw new TypeError(`HomeCommand ${id}: title es obligatorio`);
  if (typeof definition.run !== 'function') throw new TypeError(`HomeCommand ${id}: run() es obligatorio`);
  return Object.freeze({
    id,
    title,
    icon: String(definition.icon || 'command'),
    group: String(definition.group || 'Home'),
    moduleId: String(definition.moduleId || ''),
    description: String(definition.description || ''),
    aliases: freezeArray(definition.aliases),
    keywords: freezeArray(definition.keywords),
    shortcut: String(definition.shortcut || ''),
    run: definition.run,
  });
}

function scoreCommand(command, raw) {
  const query = String(raw || '').trim().toLowerCase();
  if (!query) return 1;
  const fields = [command.title, command.id, command.description, ...command.aliases, ...command.keywords]
    .map(value => String(value || '').toLowerCase());
  let score = 0;
  for (const value of fields) {
    if (value === query) score = Math.max(score, 100);
    else if (value.startsWith(query)) score = Math.max(score, 70);
    else if (value.includes(query)) score = Math.max(score, 40);
  }
  return score;
}

export function createCommandRegistry(initialCommands = []) {
  const commands = new Map();
  const aliasIndex = new Map();
  const listeners = new Set();

  const emit = event => {
    for (const listener of [...listeners]) {
      try { listener(event); } catch (error) { console.error('[Aurora Home] CommandRegistry listener failed', error); }
    }
  };

  const api = Object.freeze({
    register(definition) {
      const command = normalizeCommand(definition);
      if (commands.has(command.id)) throw new Error(`HomeCommand duplicado: ${command.id}`);
      commands.set(command.id, command);
      for (const alias of command.aliases) {
        const key = alias.toLowerCase();
        if (!aliasIndex.has(key)) aliasIndex.set(key, command.id);
      }
      emit({ type: 'register', command });
      return command;
    },

    registerMany(definitions = []) {
      return definitions.map(definition => api.register(definition));
    },

    unregister(id) {
      const key = String(id || '');
      const command = commands.get(key);
      if (!command) return false;
      commands.delete(key);
      for (const alias of command.aliases) if (aliasIndex.get(alias.toLowerCase()) === key) aliasIndex.delete(alias.toLowerCase());
      emit({ type: 'unregister', command });
      return true;
    },

    unregisterModule(moduleId) {
      const target = String(moduleId || '');
      let count = 0;
      for (const command of [...commands.values()]) if (command.moduleId === target && api.unregister(command.id)) count++;
      return count;
    },

    get(id) {
      return commands.get(String(id || '')) || null;
    },

    list() {
      return [...commands.values()];
    },

    search(query = '') {
      return [...commands.values()]
        .map(command => ({ command, score: scoreCommand(command, query) }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || a.command.title.localeCompare(b.command.title))
        .map(item => item.command);
    },

    async execute(id, input = {}, context = {}) {
      const command = api.get(id);
      if (!command) throw new Error(`HomeCommand desconocido: ${id}`);
      return command.run({ input, context, command });
    },

    async executeText(raw, context = {}) {
      const text = String(raw || '').trim().replace(/^>/, '').trim();
      if (!text) return { ok: false, error: 'command_empty' };
      const [head, ...rest] = text.split(/\s+/);
      const commandId = aliasIndex.get(head.toLowerCase()) || (commands.has(head) ? head : '');
      const command = commandId ? commands.get(commandId) : null;
      if (!command) return { ok: false, error: 'command_not_found', query: head };
      const result = await api.execute(command.id, { text: rest.join(' '), argv: rest }, context);
      return { ok: true, command: command.id, result };
    },

    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });

  for (const command of initialCommands) api.register(command);
  return api;
}

export const homeCommandRegistry = createCommandRegistry();
