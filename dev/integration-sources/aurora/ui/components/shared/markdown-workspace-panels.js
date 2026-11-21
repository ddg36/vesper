const html = (...args) => globalThis.html(...args);
import { Empty } from '../Empty.js';

// Compartido entre md-reader.js y notes-explorer.js (Scratchpad) -- los dos
// nacieron del mismo "explorador de workspace Markdown" y divergieron sin
// unificar. Ver catálogo de duplicaciones (SOL-debug-tools/debug-artifacts/
// variantes-ui.md, #4): esto cubre las piezas que eran byte-idénticas entre
// ambos (tabs de modo + dos de los tres empty-states); el resto (el aside
// de detalle de grafo y el empty-state de "Leer", que difieren en acciones
// extra) queda documentado como pendiente, no forzado acá.
export const MODE_TABS = [
  { id: 'read', label: 'Leer' },
  { id: 'doc', label: 'Mapa doc' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'tasks', label: 'Tareas' },
  { id: 'search', label: 'Buscar' },
];

export function GraphMapEmptyState() {
  return html`<${Empty} title="Sin mapa">No hay nota seleccionada.<//>`;
}

export function TasksEmptyState() {
  return html`<${Empty} title="Sin tareas">No hay checklists detectados.<//>`;
}
