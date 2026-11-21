import { AuroraSlider } from './AuroraSlider.js';
import { Icon } from './Icon.js';

const html = (...args) => globalThis.html(...args);

/**
 * Barra de tabs con ícono, reutilizable en toda Aurora. Delega el overflow
 * (flechas, scroll suave, teclado) en AuroraSlider; sólo define cómo se ve
 * cada tab: ícono, etiqueta, pin opcional y badge de estado opcional.
 */
export function IconTabs({
  items = [],
  activeId,
  onSelect,
  getId = item => item.id,
  getLabel = item => item.label,
  getIcon = item => item.icon,
  getTitle,
  isPinned = () => false,
  getBadge = () => null,
  iconSize = 14,
  height = 43,
  ariaLabel = 'Tabs',
  previousLabel = 'Anterior',
  nextLabel = 'Siguiente',
  class: className = '',
  onAuxClick,
  onContextMenu,
}) {
  return html`
    <${AuroraSlider}
      class=${`au-icon-tabs flex-1 min-w-0 ${className}`.trim()}
      ariaLabel=${ariaLabel}
      previousLabel=${previousLabel}
      nextLabel=${nextLabel}
      items=${items}
      activeId=${activeId}
      getId=${getId}
      onSelect=${onSelect}
      renderControl=${(item, { selected, index, select }) => {
        const id = getId(item);
        const badge = getBadge(item, index);
        const pinned = isPinned(item);
        return html`
          <button
            key=${id}
            type="button"
            role="tab"
            aria-selected=${selected}
            tabIndex=${selected ? 0 : -1}
            aria-current=${selected ? 'page' : null}
            class=${[
              'au-icon-tab relative inline-flex items-center gap-1.5 px-2.5 text-[9px] font-semibold whitespace-nowrap flex-shrink-0 cursor-pointer transition-colors',
              selected ? 'is-active text-aurora-text' : 'text-aurora-text-dim fx-hover',
              pinned && 'is-pinned',
            ].filter(Boolean).join(' ')}
            style=${`height:${height}px;`}
            title=${getTitle ? getTitle(item, index, selected) : getLabel(item)}
            onClick=${event => (onSelect ? onSelect(id, item, event) : select())}
            onAuxClick=${onAuxClick && (event => onAuxClick(event, item))}
            onContextMenu=${onContextMenu && (event => onContextMenu(event, item))}
          >
            <${Icon} name=${getIcon(item)} size=${iconSize}/>
            <span class="au-icon-tab-label">${getLabel(item)}</span>
            ${pinned && html`<span class="au-icon-tab-pin" title="Fijado"><${Icon} name="pin" size=${8}/></span>`}
            ${badge && html`
              <span
                class=${`au-icon-tab-badge is-${badge.tone || 'info'}`}
                title=${badge.label || ''}
                aria-label=${badge.label || ''}
              >${badge.text || '●'}</span>
            `}
          </button>
        `;
      }}
    />
  `;
}
