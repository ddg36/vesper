const html = (...args) => globalThis.html(...args);
const { useEffect, useRef } = globalThis.preactHooks;

import { Icon } from './Icon.js';

/**
 * Selector horizontal reutilizable de Aurora.
 *
 * El slider sólo controla la selección. El contenido asociado debe vivir fuera
 * de este componente para que cambiar de elemento nunca implique desmontarlo.
 */
export function AuroraSlider({
  items = [],
  activeId,
  onSelect,
  getId = item => item?.id,
  renderItem = item => item?.label || getId(item),
  renderControl,
  ariaLabel = 'Selector',
  previousLabel = 'Anterior',
  nextLabel = 'Siguiente',
  class: className = '',
}) {
  const railRef = useRef(null);
  const ids = items.map(getId);
  const activeIndex = Math.max(0, ids.indexOf(activeId));

  const selectAt = index => {
    if (!items.length) return;
    const normalized = (index + items.length) % items.length;
    onSelect?.(ids[normalized], items[normalized]);
  };

  useEffect(() => {
    const active = railRef.current?.querySelector?.('[aria-selected="true"]');
    active?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }, [activeId, items.length]);

  const onKeyDown = event => {
    if (!items.length) return;
    if (event.key === 'ArrowLeft') selectAt(activeIndex - 1);
    else if (event.key === 'ArrowRight') selectAt(activeIndex + 1);
    else if (event.key === 'Home') selectAt(0);
    else if (event.key === 'End') selectAt(items.length - 1);
    else return;
    event.preventDefault();
  };

  return html`
    <div class=${`aurora-slider ${className}`.trim()} role="group" aria-label=${ariaLabel}>
      <button class="aurora-slider__arrow" type="button" onClick=${() => selectAt(activeIndex - 1)}
        disabled=${items.length < 2} aria-label=${previousLabel} title=${previousLabel}>
        <${Icon} name="chevronLeft" size=${14}/>
      </button>
      <div class="aurora-slider__viewport">
        <div class="aurora-slider__rail" ref=${railRef} role="tablist" onKeyDown=${onKeyDown}>
          ${items.map((item, index) => {
            const id = getId(item);
            const selected = id === activeId;
            const customControl = renderControl?.(item, {
              id, selected, index,
              select: () => onSelect?.(id, item),
            });
            if (customControl) return customControl;
            return html`<button
              key=${id}
              type="button"
              role="tab"
              class=${`aurora-slider__item${selected ? ' is-active' : ''}`}
              aria-selected=${selected}
              tabIndex=${selected ? 0 : -1}
              onClick=${() => onSelect?.(id, item)}
            >${renderItem(item, { selected, index })}</button>`;
          })}
        </div>
      </div>
      <button class="aurora-slider__arrow" type="button" onClick=${() => selectAt(activeIndex + 1)}
        disabled=${items.length < 2} aria-label=${nextLabel} title=${nextLabel}>
        <${Icon} name="chevronRight" size=${14}/>
      </button>
    </div>
  `;
}
