const { html } = globalThis;
const { useState, useRef, useEffect, useCallback } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.js';

// Sin Embla (no hay bundler acá) -- scroll nativo con CSS scroll-snap +
// scrollTo(). La "api" que expone setApi es un subset chico pero real de
// la de Embla (scrollPrev/Next/To, selectedScrollSnap, scrollSnapList, on),
// suficiente para los usos reales: indicadores, contador, autoplay.
export function Carousel({ orientation = 'horizontal', opts, setApi, className = '', children }) {
  const viewportRef = useRef(null);
  const listenersRef = useRef({});
  const apiRef = useRef({});
  const [canPrev, setCanPrev] = useState(false);
  const [canNext, setCanNext] = useState(false);
  const [selected, setSelected] = useState(0);
  const [count, setCount] = useState(0);
  const isVertical = orientation === 'vertical';
  const loop = !!opts?.loop;
  // Igual que ButtonGroup -- en vertical la rueda ya hace lo suyo naturalmente.
  useWheelHorizontalScroll(isVertical ? { current: null } : viewportRef);

  const items = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return [];
    return Array.from(el.querySelectorAll(':scope > .au-carousel-content > .au-carousel-item'));
  }, []);

  const measure = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const kids = items();
    setCount(kids.length);
    const scrollPos = isVertical ? el.scrollTop : el.scrollLeft;
    const maxScroll = (isVertical ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth);
    setCanPrev(loop ? kids.length > 1 : scrollPos > 4);
    setCanNext(loop ? kids.length > 1 : scrollPos < maxScroll - 4);
    let idx = 0;
    let best = Infinity;
    kids.forEach((it, i) => {
      const pos = isVertical ? it.offsetTop : it.offsetLeft;
      const d = Math.abs(pos - scrollPos);
      if (d < best) { best = d; idx = i; }
    });
    setSelected(idx);
  }, [isVertical, loop, items]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { el.removeEventListener('scroll', measure); ro.disconnect(); };
  }, [measure]);

  const scrollToIndex = useCallback((i) => {
    const kids = items();
    if (!kids.length) return;
    const idx = loop ? (i + kids.length) % kids.length : Math.max(0, Math.min(kids.length - 1, i));
    const item = kids[idx];
    const el = viewportRef.current;
    if (!item || !el) return;
    if (isVertical) el.scrollTo({ top: item.offsetTop, behavior: 'smooth' });
    else el.scrollTo({ left: item.offsetLeft, behavior: 'smooth' });
  }, [items, isVertical, loop]);

  const scrollPrev = useCallback(() => scrollToIndex(selected - 1), [scrollToIndex, selected]);
  const scrollNext = useCallback(() => scrollToIndex(selected + 1), [scrollToIndex, selected]);

  // Objeto estable (misma identidad todo el ciclo de vida) -- los métodos
  // se reasignan cada render para no quedar con closures viejas de
  // selected/count, pero setApi se llama una sola vez, como Embla.
  apiRef.current.scrollPrev = scrollPrev;
  apiRef.current.scrollNext = scrollNext;
  apiRef.current.scrollTo = scrollToIndex;
  apiRef.current.canScrollPrev = () => canPrev;
  apiRef.current.canScrollNext = () => canNext;
  apiRef.current.selectedScrollSnap = () => selected;
  apiRef.current.scrollSnapList = () => Array.from({ length: count }, (_, i) => i);
  apiRef.current.on = (evt, fn) => {
    (listenersRef.current[evt] || (listenersRef.current[evt] = [])).push(fn);
  };
  apiRef.current.off = (evt, fn) => {
    listenersRef.current[evt] = (listenersRef.current[evt] || []).filter(f => f !== fn);
  };

  useEffect(() => { setApi?.(apiRef.current); }, []);

  const prevSelectedRef = useRef(selected);
  useEffect(() => {
    if (prevSelectedRef.current !== selected) {
      prevSelectedRef.current = selected;
      (listenersRef.current.select || []).forEach(fn => fn(apiRef.current));
    }
  }, [selected]);

  function onKeyDown(e) {
    const prevKey = isVertical ? 'ArrowUp' : 'ArrowLeft';
    const nextKey = isVertical ? 'ArrowDown' : 'ArrowRight';
    if (e.key === prevKey) { e.preventDefault(); scrollPrev(); }
    else if (e.key === nextKey) { e.preventDefault(); scrollNext(); }
  }

  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  const cloned = kids.map(child => {
    if (child?.type === CarouselContent) return cloneElement(child, { viewportRef, orientation, align: opts?.align, selected });
    if (child?.type === CarouselPrevious) return cloneElement(child, { onClick: scrollPrev, disabled: !canPrev });
    if (child?.type === CarouselNext) return cloneElement(child, { onClick: scrollNext, disabled: !canNext });
    return child;
  });

  const cls = ['au-carousel', isVertical && 'au-carousel-vertical', className].filter(Boolean).join(' ');
  return html`
    <div class=${cls} role="region" aria-roledescription="carousel" tabIndex="0" onKeyDown=${onKeyDown}>
      ${cloned}
    </div>
  `;
}

export function CarouselContent({ viewportRef, orientation = 'horizontal', align, selected, className = '', children }) {
  const cls = ['au-carousel-content', orientation === 'vertical' && 'au-carousel-content-vertical', align === 'center' && 'au-carousel-align-center', className].filter(Boolean).join(' ');
  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  let itemIndex = -1;
  const cloned = kids.map(child => {
    if (child?.type !== CarouselItem) return child;
    itemIndex += 1;
    return cloneElement(child, { active: itemIndex === selected });
  });
  return html`
    <div class="au-carousel-viewport" ref=${viewportRef}>
      <div class=${cls}>${cloned}</div>
    </div>
  `;
}

export function CarouselItem({ active, className = '', children }) {
  const cls = ['au-carousel-item', active && 'au-carousel-item-active', className].filter(Boolean).join(' ');
  return html`<div class=${cls} role="group" aria-roledescription="slide" aria-current=${active ? 'true' : undefined}>${children}</div>`;
}

export function CarouselPrevious({ onClick, disabled, className = '' }) {
  return html`
    <button type="button" class=${['au-carousel-nav au-carousel-nav-prev', className].filter(Boolean).join(' ')} onClick=${onClick} disabled=${disabled} aria-label="Anterior">
      <${Icon} name="chevronLeft" size=${16} />
    </button>
  `;
}

export function CarouselNext({ onClick, disabled, className = '' }) {
  return html`
    <button type="button" class=${['au-carousel-nav au-carousel-nav-next', className].filter(Boolean).join(' ')} onClick=${onClick} disabled=${disabled} aria-label="Siguiente">
      <${Icon} name="chevronRight" size=${16} />
    </button>
  `;
}


function Slide({ n }) {
  return html`
    <div class="au-carousel-demo-slide">
      <span>${n}<//>
    </div>
  `;
}

export function Demo() {
  const [api, setApi] = useState(null);
  const [current, setCurrent] = useState(0);
  const [count, setCount] = useState(0);
  const [autoplay, setAutoplay] = useState(false);

  useEffect(() => {
    if (!api) return undefined;
    setCount(api.scrollSnapList().length);
    setCurrent(api.selectedScrollSnap() + 1);
    const onSelect = () => setCurrent(api.selectedScrollSnap() + 1);
    api.on('select', onSelect);
    return () => api.off('select', onSelect);
  }, [api]);

  // "Plugin" de autoplay, casero -- mismo resultado que
  // embla-carousel-autoplay pero sin la librería (no hay bundler acá).
  useEffect(() => {
    if (!api || !autoplay) return undefined;
    const id = setInterval(() => api.scrollNext(), 2000);
    return () => clearInterval(id);
  }, [api, autoplay]);

  return html`
    <div class="flex flex-col gap-6">
      <div>
        <p class="au-carousel-demo-label">Básico<//>
        <${Carousel} className="au-carousel-demo-basic" opts=${{ loop: true }} setApi=${setApi}>
          <${CarouselContent}>
            ${Array.from({ length: 5 }, (_, i) => html`<${CarouselItem} key=${i}><${Slide} n=${i + 1} /><//>`)}
          <//>
          <${CarouselPrevious} />
          <${CarouselNext} />
        <//>
        <p class="au-carousel-demo-caption">Slide ${current} de ${count}<//>
      </div>

      <div>
        <p class="au-carousel-demo-label">Tamaños (basis-1/3)<//>
        <${Carousel} className="au-carousel-demo-basic">
          <${CarouselContent}>
            ${Array.from({ length: 6 }, (_, i) => html`<${CarouselItem} key=${i} className="au-carousel-basis-third"><${Slide} n=${i + 1} /><//>`)}
          <//>
          <${CarouselPrevious} />
          <${CarouselNext} />
        <//>
      </div>

      <div>
        <p class="au-carousel-demo-label">Espaciado + centrado<//>
        <${Carousel} className="au-carousel-demo-basic" opts=${{ align: 'center' }}>
          <${CarouselContent} className="au-carousel-gap">
            ${Array.from({ length: 6 }, (_, i) => html`<${CarouselItem} key=${i} className="au-carousel-basis-half au-carousel-gap-item"><${Slide} n=${i + 1} /><//>`)}
          <//>
          <${CarouselPrevious} />
          <${CarouselNext} />
        <//>
      </div>

      <div>
        <p class="au-carousel-demo-label">Vertical<//>
        <${Carousel} orientation="vertical" className="au-carousel-demo-vertical">
          <${CarouselContent}>
            ${Array.from({ length: 4 }, (_, i) => html`<${CarouselItem} key=${i}><${Slide} n=${i + 1} /><//>`)}
          <//>
          <${CarouselPrevious} />
          <${CarouselNext} />
        <//>
      </div>

      <div class="flex items-center gap-2">
        <input type="checkbox" id="au-carousel-demo-autoplay" checked=${autoplay} onChange=${e => setAutoplay(e.currentTarget.checked)} />
        <label for="au-carousel-demo-autoplay" style="font-size:12.5px;color:var(--aurora-text-dim);">Autoplay sobre el carousel básico de arriba (cada 2s, loop)<//>
      </div>
    </div>
  `;
}
