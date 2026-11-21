const html = (...args) => globalThis.html(...args);

import { Icon } from '../Icon.js';
import { iconButtonClass, ICON_BTN_SQUARE } from '../shared/iconButton.js';
import { TABS } from '../../modules/navbar/scripts/nav-tabs.js';

// Divisor arrastrable: mueve el mouse sin soltar para correr la proporción
// de un costado a otro. La proporción se calcula contra el propio grid
// (.aurora-main), padre de este divisor, no hace falta ref externa.
export function SplitDivider({ onRatioChange }) {
  const onMouseDown = (e) => {
    e.preventDefault();
    const container = e.currentTarget.parentElement;
    // El mousemove crudo dispara re-render de todo el árbol (incluye
    // iframes pesados de UI Studio) en cada pixel -- rAF lo cap a un
    // commit por frame en vez de uno por evento del mouse (que en mouses
    // de alto polling puede ser varias veces por frame).
    let rafId = null;
    let pending = null;
    const flush = () => {
      rafId = null;
      if (pending !== null) onRatioChange(pending);
    };
    const onMove = (ev) => {
      const rect = container.getBoundingClientRect();
      pending = (ev.clientX - rect.left) / rect.width;
      if (rafId === null) rafId = requestAnimationFrame(flush);
    };
    const onUp = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (pending !== null) onRatioChange(pending);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      container.classList.remove('au-split-dragging');
    };
    container.classList.add('au-split-dragging');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };
  return html`<div class="" style=${{ gridColumn: '2', gridRow: '1' }} onMouseDown=${onMouseDown}></div>`;
}

// Capa de chrome de un panel de split: header con acciones cuando tiene una
// vista asignada, selector flotante en grid cuando está vacío. Nunca contiene
// el módulo en sí (eso lo monta app.js) -- solo se superpone en la misma
// celda de grid, así el módulo de abajo nunca se desmonta al cambiar de panel.
export function PaneChrome({ slot, tabId, otherTabId, focused, onFocus, onClose, onUnsplit, onPick, style }) {
  const meta = TABS.find(t => t.id === tabId);

  return html`
    <div class="" data-slot=${slot} data-focused=${focused ? 'true' : 'false'} style=${style}>
      ${tabId ? html`
        <div class="" onMouseDown=${() => onFocus(slot)}>
          <span class="">
            <${Icon} name=${meta?.icon || 'grid'} size=${13} />
            ${meta?.label || tabId}
          </span>
          <div class="">
            <button type="button" class=${iconButtonClass(false, ICON_BTN_SQUARE)} title="Cerrar este panel" onClick=${() => onClose(slot)}>
              <${Icon} name="close" size=${13} />
            </button>
            <button type="button" class=${iconButtonClass(false, ICON_BTN_SQUARE)} title="Salir de split y expandir este panel" onClick=${() => onUnsplit(slot)}>
              <${Icon} name="expand" size=${13} />
            </button>
          </div>
        </div>
      ` : html`
        <div class="">
          <div class="">Elegí qué mostrar</div>
          <div class="">
            ${TABS.filter(t => t.id !== otherTabId).map(t => html`
              <button key=${t.id} type="button" class="" onClick=${() => onPick(slot, t.id)}>
                <${Icon} name=${t.icon} size=${18} />
                <span>${t.label}</span>
              </button>
            `)}
          </div>
        </div>
      `}
    </div>
  `;
}

export default PaneChrome;
