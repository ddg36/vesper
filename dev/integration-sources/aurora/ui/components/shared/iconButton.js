const { useEffect, useRef, useState } = globalThis.preactHooks;
const html = (...args) => globalThis.html(...args);

export const BTN_SAFE = 'whitespace-nowrap flex-shrink-0';

export const BTN_HEIGHT = 'au-control-height';

export function iconButtonClass(active, extra = '') {
  return [
    'flex items-center justify-center transition-colors cursor-pointer overflow-hidden',
    BTN_SAFE,
    active ? 'bg-white/10 text-white' : 'text-white/40 hover:text-white/70 hover:bg-white/5',
    extra,
  ].filter(Boolean).join(' ');
}

export const ICON_BTN_SIZE = `au-icon-button-size ${BTN_HEIGHT}`;
export const ICON_BTN_SQUARE = `${ICON_BTN_SIZE} rounded-md`;

export const TOOLBAR_ROW = 'flex items-center justify-between flex-wrap gap-2';
export const TOOLBAR_GROUP = 'flex items-center flex-wrap gap-1';

export function useWheelHorizontalScroll(ref) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (e) => {
      if (e.deltaY === 0) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref]);
}

export function useFloatingMenu({ anchor = 'below', matchWidth = false, openControlled, onRequestClose } = {}) {
  const [openState, setOpenState] = useState(false);
  const controlled = openControlled !== undefined;
  const open = controlled ? openControlled : openState;
  const anchorRef = useRef(null);
  const portalRef = useRef(null);
  const [, forceRender] = useState(0);

  const toggle = () => setOpenState(o => !o);
  const close = () => setOpenState(false);

  // Un menu controlado (openControlled) no tiene "close" propio -- su estado
  // vive en el padre. Sin onRequestClose, clickear afuera no hacia NADA y el
  // menu quedaba pegado para siempre; con el, el padre decide como cerrarlo.
  useEffect(() => {
    if (!open || (controlled && !onRequestClose)) return;
    const onDown = (e) => {
      if (portalRef.current?.contains(e.target) || anchorRef.current?.contains(e.target)) return;
      if (controlled) onRequestClose(); else close();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, controlled, onRequestClose]);

  useEffect(() => {
    if (!open) return;
    const el = document.createElement('div');
    document.body.appendChild(el);
    portalRef.current = el;
    forceRender(n => n + 1);
    return () => {
      preact.render(null, el);
      try { document.body.removeChild(el); } catch (_) {}
      portalRef.current = null;
    };
  }, [open]);

  // FloatingMenu() calcula la posicion (getBoundingClientRect del anchor)
  // solo cuando el componente dueño vuelve a renderizar -- hacer scroll no
  // dispara eso, asi que el menu quedaba flotando en su posicion vieja
  // mientras el boton que lo abrio se movia debajo (ancestor scroll incluido,
  // por eso capture:true). forceRender fuerza el recalculo en cada evento.
  useEffect(() => {
    if (!open) return;
    const onScroll = () => forceRender(n => n + 1);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll, { capture: true });
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  function FloatingMenu({ children, class: cls }) {
    if (!open || !portalRef.current || !anchorRef.current) return null;
    const rect = anchorRef.current.getBoundingClientRect();
    const width = matchWidth ? `width:${rect.width}px;` : '';
    const anchorRight = rect.left > window.innerWidth / 2;
    const maxW = anchorRight ? rect.right - 8 : window.innerWidth - rect.left - 8;
    const horiz = matchWidth
      ? `left:${rect.left}px;`
      : (anchorRight
          ? `right:${window.innerWidth - rect.right}px;max-width:${maxW}px;`
          : `left:${rect.left}px;max-width:${maxW}px;`);
    let style;
    if (anchor === 'above') {
      const spaceAbove = rect.top - 8;
      style = `position:fixed;bottom:${window.innerHeight - rect.top + 4}px;${horiz}${width}z-index:9999;max-height:${Math.max(120, spaceAbove)}px;overflow:auto;`;
    } else if (anchor === 'fill') {
      const railRect = anchorRef.current.closest('aside')?.getBoundingClientRect() || rect;
      style = `position:fixed;top:0;bottom:0;left:${railRect.left}px;${width}z-index:9999;`;
    } else if (anchor === 'center') {
      const bounds = anchorRef.current.closest('[data-float-bounds]')?.getBoundingClientRect()
        || { left: 0, right: window.innerWidth, top: 0, bottom: window.innerHeight };
      const margin = 16;
      style = `position:fixed;left:${bounds.left + margin}px;right:${window.innerWidth - bounds.right + margin}px;top:${bounds.top + margin}px;bottom:${window.innerHeight - bounds.bottom + margin}px;z-index:9999;`;
    } else if (anchor === 'beside') {
      // Submenu en cascada (carpeta dentro de un flyout ya abierto): se abre
      // hacia el costado del trigger, no debajo -- si no entra a la derecha
      // (cerca del borde de la ventana), cae a la izquierda.
      const top = Math.min(rect.top, window.innerHeight - 60);
      const spaceRight = window.innerWidth - rect.right - 8;
      const openLeft = spaceRight < 200;
      const maxHeight = Math.max(120, window.innerHeight - top - 8);
      style = openLeft
        ? `position:fixed;right:${window.innerWidth - rect.left + 4}px;top:${top}px;${width}z-index:9999;max-height:${maxHeight}px;overflow:auto;`
        : `position:fixed;left:${rect.right + 4}px;top:${top}px;${width}z-index:9999;max-height:${maxHeight}px;overflow:auto;`;
    } else {
      // Sin esto, un menu "below" cerca del borde inferior de la ventana
      // (ej. el switch de tipo de bloque en el ultimo bloque de una nota
      // larga) se abria siempre hacia abajo y quedaba cortado contra el
      // borde -- sin scroll, sin forma de ver el resto de las opciones. Si
      // hay mas lugar arriba que abajo, se abre para arriba; y en cualquier
      // caso se limita a la altura disponible con scroll interno como red
      // de seguridad.
      const spaceBelow = window.innerHeight - rect.bottom - 8;
      const spaceAbove = rect.top - 8;
      const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
      style = openUp
        ? `position:fixed;bottom:${window.innerHeight - rect.top + 4}px;${horiz}${width}z-index:9999;max-height:${Math.max(120, spaceAbove)}px;overflow:auto;`
        : `position:fixed;top:${rect.bottom + 4}px;${horiz}${width}z-index:9999;max-height:${Math.max(120, spaceBelow)}px;overflow:auto;`;
    }
    preact.render(html`<div class=${cls || ''} style=${style}>${children}</div>`, portalRef.current);
    return null;
  }

  return { open, anchorRef, toggle, close, FloatingMenu };
}

export function useAutoFitRow() {
  const rowRef = useRef(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;

    const measure = () => {
      const n = row.children.length;
      if (n === 0) { setScale(1); return; }

      const measureAt = (padX, gap) => {
        const clone = row.cloneNode(true);
        clone.style.position = 'absolute';
        clone.style.visibility = 'hidden';
        clone.style.width = 'auto';
        clone.style.flexWrap = 'nowrap';
        clone.style.gap = `${gap}px`;
        Array.from(clone.children).forEach(child => {
          child.style.paddingLeft = `${padX}px`;
          child.style.paddingRight = `${padX}px`;
        });
        row.parentElement.appendChild(clone);
        const w = clone.scrollWidth;
        clone.remove();
        return w;
      };

      const have = row.clientWidth * 0.95;
      const needFull = measureAt(10, 4);
      if (needFull <= have || needFull === 0) { setScale(1); return; }

      const FLOOR = 0.15;
      const needMin = measureAt(10 * FLOOR, 4 * FLOOR);
      if (needFull === needMin) { setScale(FLOOR); return; }
      const t = (needFull - have) / (needFull - needMin);
      setScale(Math.max(FLOOR, 1 - Math.min(1, t) * (1 - FLOOR)));
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(row);
    return () => ro.disconnect();
  }, []);

  return { rowRef, scale, gapPx: 4 * scale, padXPx: 10 * scale };
}

export function AutoFitChips({ class: cls, children, scroll = false, scrollStep = 140, title }) {
  // scroll=true: los chips NO se van a una fila nueva cuando no caben. En su
  // lugar la fila scrollea en horizontal (rueda del ratón + trackpad) con la
  // barra oculta por CSS (.aurora-hscroll). Se sigue usando el auto-fit para
  // que el padding/gap se adapten al ancho visible. Sin scroll, el
  // comportamiento histórico: flex-wrap y se van envolviendo. Opt-in a
  // propósito: muchos usos dependen del wrap (ej. filtros en drawers).
  const fit = useAutoFitRow();
  const ref = useRef(null);
  useEffect(() => {
    if (!scroll) return;
    const el = ref.current;
    if (!el) return;
    const onWheel = e => {
      const dy = Number(e.deltaY) || 0;
      const dx = Number(e.deltaX) || 0;
      const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
      if (!delta) return;
      // Si ya está al tope y la rueda empuja hacia el mismo lado, dejamos que
      // la página scrollee: no secuestramos el gesto al llegar al borde.
      const max = el.scrollWidth - el.clientWidth;
      if (max <= 0) return;
      if ((delta < 0 && el.scrollLeft <= 0) || (delta > 0 && el.scrollLeft >= max - 1)) return;
      e.preventDefault();
      el.scrollLeft += delta;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scroll]);

  const kids = preact.toChildArray(children).map(child =>
    child && child.props ? preact.cloneElement(child, { padX: fit.padXPx }) : child
  );
  // Mientras scroll=true, el row va sin flex-wrap: es esencialmente un rail
  // horizontal. El ref combinado mantiene el ResizeObserver del auto-fit.
  const setRefs = node => {
    fit.rowRef.current = node;
    ref.current = node;
  };
  const baseCls = scroll ? 'flex flex-nowrap aurora-hscroll' : 'flex flex-wrap';
  return html`<div ref=${setRefs} class=${[baseCls, cls].filter(Boolean).join(' ')} style=${`gap:${fit.gapPx}px;`} title=${title}>${kids}</div>`;
}
