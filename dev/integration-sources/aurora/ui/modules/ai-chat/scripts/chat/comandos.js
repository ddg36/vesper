import { signal } from '../../../../store.js';
import { fetchCommands } from '../../../../components/shared/ai-chat-ws.js';

export const comandosPi = signal([]);

let _cargando = null;

export function cargarComandos(force = false) {
  if (!force && comandosPi.value.length) return Promise.resolve(comandosPi.value);
  if (!_cargando) {
    _cargando = fetchCommands().then(lista => {
      comandosPi.value = lista;
      _cargando = null;
      return lista;
    });
  }
  return _cargando;
}

export function filtrarComandos(lista, texto) {
  const q = (texto || '').replace(/^\//, '').trim().toLowerCase();
  if (!q) return lista;
  const rank = c => {
    const name = (c.name || '').toLowerCase();
    return name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3;
  };
  return lista.filter(c =>
    (c.name || '').toLowerCase().includes(q) ||
    (c.description || '').toLowerCase().includes(q)
  ).sort((a, b) => rank(a) - rank(b));
}

export function iconoComando(source) {
  if (source === 'builtin') return 'settings';
  if (source === 'extension') return 'puzzle';
  if (source === 'skill') return 'book';
  if (source === 'template') return 'note';
  return 'command';
}
