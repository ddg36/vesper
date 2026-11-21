import { homeCommandRegistry } from './command-registry.js';

let activeContext = null;
let bindingToken = 0;
const pending = [];

async function flush() {
  if (!activeContext || !pending.length) return;
  while (activeContext && pending.length) {
    const item = pending.shift();
    clearTimeout(item.timer);
    try {
      const result = item.kind === 'text'
        ? await homeCommandRegistry.executeText(item.value, activeContext)
        : await homeCommandRegistry.execute(item.value, item.input || {}, activeContext);
      item.resolve(result);
    } catch (error) {
      item.reject(error);
    }
  }
}

export function bindHomeCommandContext(context) {
  const token = ++bindingToken;
  activeContext = context && typeof context === 'object' ? context : null;
  queueMicrotask(() => flush());
  return () => {
    if (token === bindingToken) activeContext = null;
  };
}

function enqueue(kind, value, input = {}) {
  if (activeContext) {
    return kind === 'text'
      ? homeCommandRegistry.executeText(value, activeContext)
      : homeCommandRegistry.execute(value, input, activeContext);
  }
  return new Promise((resolve, reject) => {
    const item = { kind, value, input, resolve, reject, timer: null };
    item.timer = setTimeout(() => {
      const index = pending.indexOf(item);
      if (index >= 0) pending.splice(index, 1);
      reject(new Error('Home no estuvo disponible para ejecutar el comando'));
    }, 8000);
    pending.push(item);
  });
}

export function requestHomeCommand(id, input = {}) {
  return enqueue('id', String(id || ''), input);
}

export function requestHomeCommandText(raw) {
  return enqueue('text', String(raw || ''));
}

export function homeCommandContextReady() {
  return Boolean(activeContext);
}

export function pendingHomeCommands() {
  return pending.length;
}
