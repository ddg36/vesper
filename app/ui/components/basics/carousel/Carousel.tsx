import { h } from 'preact';
import { useState, useRef, useEffect, useCallback } from 'preact/hooks';
import { cloneElement } from 'preact';
import { frameTask } from '../_shared/frameTask.ts';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.tsx';
import './carousel.css';

// No Embla (no bundler here) -- native scroll with CSS scroll-snap +
// scrollTo(). The "api" exposed via setApi is a small but real subset of
// Embla's (scrollPrev/Next/To, selectedScrollSnap, scrollSnapList, on),
// enough for real uses: indicators, counter, autoplay.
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
  // Same as ButtonGroup -- in vertical the wheel already does its thing naturally.
  useWheelHorizontalScroll(viewportRef, !isVertical);

  const items = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return [];
    return Array.from(el.querySelectorAll(':scope > .vesper-carousel-content > .vesper-carousel-item'));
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
    const task = frameTask(measure);
    measure();
    el.addEventListener('scroll', task.schedule, { passive: true });
    const ro = new ResizeObserver(task.schedule);
    ro.observe(el);
    const content = el.firstElementChild;
    if (content) ro.observe(content);
    const changed = new MutationObserver(task.schedule);
    changed.observe(el, { childList: true, subtree: true });
    return () => { task.cancel(); el.removeEventListener('scroll', task.schedule); ro.disconnect(); changed.disconnect(); };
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

  // Stable object (same identity for the whole lifecycle) -- methods
  // are reassigned each render to avoid stale closures of
  // selected/count, but setApi is called once, like Embla.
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

  const cls = ['vesper-carousel', isVertical && 'vesper-carousel-vertical', className].filter(Boolean).join(' ');
  return <div class={cls} role="region" aria-roledescription="carousel" tabIndex="0" onKeyDown={onKeyDown}>
      {cloned}
    </div>;
}

export function CarouselContent({ viewportRef, orientation = 'horizontal', align, selected, className = '', children }) {
  const cls = ['vesper-carousel-content', orientation === 'vertical' && 'vesper-carousel-content-vertical', align === 'center' && 'vesper-carousel-align-center', className].filter(Boolean).join(' ');
  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  let itemIndex = -1;
  const cloned = kids.map(child => {
    if (child?.type !== CarouselItem) return child;
    itemIndex += 1;
    return cloneElement(child, { active: itemIndex === selected });
  });
  return <div class="vesper-carousel-viewport" ref={viewportRef}>
      <div class={cls}>{cloned}</div>
    </div>;
}

export function CarouselItem({ active, className = '', children }) {
  const cls = ['vesper-carousel-item', active && 'vesper-carousel-item-active', className].filter(Boolean).join(' ');
  return <div class={cls} role="group" aria-roledescription="slide" aria-current={active ? 'true' : undefined}>{children}</div>;
}

export function CarouselPrevious({ onClick, disabled, className = '' }) {
  return <button type="button" class={['vesper-carousel-nav vesper-carousel-nav-prev', className].filter(Boolean).join(' ')} onClick={onClick} disabled={disabled} aria-label="Previous">
      <Icon name="chevronLeft" size={16}  />
    </button>;
}

export function CarouselNext({ onClick, disabled, className = '' }) {
  return <button type="button" class={['vesper-carousel-nav vesper-carousel-nav-next', className].filter(Boolean).join(' ')} onClick={onClick} disabled={disabled} aria-label="Next">
      <Icon name="chevronRight" size={16}  />
    </button>;
}
