import './floating.css';
import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState, useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { Portal } from '/ui/components/basics/_shared/Portal.tsx';
import { frameTask } from './frameTask.ts';

// Motor de posicionamiento genérico para paneles que flotan fuera de su
// contenedor normal (dropdown-menu, flyout-menu, cualquier cosa que necesite
// escapar de un ancestro con overflow:auto/hidden). Porta a la habitación o
// área con tema más cercana al anchor (ver Portal), mide el panel YA MONTADO
// (no un alto/ancho estimado) y elige el lado con espacio real -- misma idea
// que calcularPosicion() del flyout de música, acá generalizada para que la
// reusen otros componentes en vez de que cada uno la reimplemente.
//
// axis:
//  - 'vertical'   -- cuelga del anchor hacia abajo, voltea arriba si no
//                     entra (menús que se abren desde un trigger horizontal).
//  - 'horizontal' -- se abre a la derecha del anchor, voltea a la izquierda
//                     si no entra (submenús/carpetas en cascada).
//
// Se reubica solo: al hacer scroll en cualquier contenedor, al cambiar el
// tamaño de la ventana, o cuando el panel o el anchor cambian de tamaño (un
// sub-submenú que agrega filas). Dentro de una habitación (layout `contain`)
// un position:fixed cuenta desde la habitación, no desde la ventana: el
// origen se mide (dónde cae top:0/left:0) y se descuenta, y el espacio
// disponible es la ventana recortada a la habitación.
//
// El componente con el ref+useLayoutEffect (FloatingPanelInner) tiene que
// vivir COMO HIJO de Portal, no envolviéndolo -- Portal monta ese árbol con
// su propio preact.render() interno, disparado desde un useEffect normal
// (no layout) de Portal. Si el ref+efecto quedan afuera (en el árbol
// principal), el layout effect corre antes de que Portal haya montado el
// div real y anchorEl/elRef.current llegan tarde -- el panel se queda
// pegado en top:0;left:0;visibility:hidden. Así se rompió la primera vez
// que se refactorizó esto.
// panelRef (opcional) recibe el nodo DOM real ya montado -- para quien
// necesite medir el panel desde afuera (ver zona viva en FlyoutFolderRow:
// cada fila sólo debe chequear SU PROPIO panel directo, nunca un query
// global de 'cualquier panel', que termina incluyendo paneles de ramas
// hermanas sin relación).
// matchWidth (sólo eje vertical): el panel toma el ancho del anchor en vez
// del suyo propio -- Select lo necesita (su CSS no-portal usaba
// left:0;right:0 para calzar con el trigger, algo que un panel portado ya
// no hereda solo). DropdownMenu/Popover no lo usan porque su contenido
// decide su propio ancho (min-width, no 'igual al trigger').
export function FloatingPanel({ anchorEl, axis = 'vertical', align = 'start', prefer = 'down', gap = 6, margin = 8, matchWidth = false, class: cls, role, id, panelRef, onMouseEnter, onMouseLeave, children, forceBody = false }: any) {
  return <Portal from={forceBody ? null : anchorEl}>
      <FloatingPanelInner anchorEl={anchorEl} axis={axis} align={align} prefer={prefer} gap={gap} margin={margin} matchWidth={matchWidth} class={cls} role={role} id={id} panelRef={panelRef} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
        {children}
      </FloatingPanelInner>
    </Portal>;
}

function FloatingPanelInner({ anchorEl, axis, align, prefer, gap, margin, matchWidth, class: cls, role, id, panelRef, onMouseEnter, onMouseLeave, children }: any) {
  const elRef = useRef<HTMLElement | null>(null);
  const setRef = (node: HTMLElement | null) => { elRef.current = node; if (panelRef) panelRef.current = node; };
  // right / bottom: auto — a panel's CSS from its non-portaled days (a
  // dropdown aligned `end` had `right: 0`) would otherwise stretch it from
  // its left to the window's edge.
  const [style, setStyle] = useState('position:fixed;top:0;left:0;right:auto;bottom:auto;visibility:hidden;');

  const place = () => {
    const el = elRef.current;
    if (!el || !anchorEl || !anchorEl.isConnected) return;
    const anchorRect = anchorEl.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    // Dónde cae top:0/left:0: la ventana, o la habitación donde vive el panel.
    const origin = { x: box.left - (parseFloat(el.style.left) || 0), y: box.top - (parseFloat(el.style.top) || 0) };
    const room = el.closest('[data-vesper-room]')?.getBoundingClientRect();
    const view = {
      left: Math.max(0, room?.left ?? 0),
      top: Math.max(0, room?.top ?? 0),
      right: Math.min(window.innerWidth, room?.right ?? Infinity),
      bottom: Math.min(window.innerHeight, room?.bottom ?? Infinity),
    };
    // El alto de TODO el contenido, aunque un max-height anterior lo recorte.
    const content = { width: box.width, height: Math.max(box.height, el.scrollHeight + (box.height - el.clientHeight)) };
    let top: number, left: number, maxHeight: number, widthStyle = '';

    if (axis === 'horizontal') {
      const spaceRight = view.right - anchorRect.right - gap - margin;
      const spaceLeft = anchorRect.left - view.left - gap - margin;
      // Flip only when the panel fits entirely on the left. Comparing two
      // negative spaces can otherwise pull a cascading submenu to the viewport edge.
      const openLeft = spaceRight < content.width && spaceLeft >= content.width;
      left = openLeft
        ? anchorRect.left - gap - content.width
        : anchorRect.right + gap;
      // No room on either side (a sub-panel of a menu as wide as its area):
      // it stays inside, over its parent, instead of leaving the screen.
      left = Math.max(view.left + margin, Math.min(left, view.right - content.width - margin));
      top = Math.max(view.top + margin, Math.min(anchorRect.top, view.bottom - content.height - margin));
      // El alto nunca se pasa del espacio real hacia abajo desde `top`: si el
      // contenido crece, el panel queda contenido (con scroll) en vez de
      // salirse por abajo.
      maxHeight = Math.max(48, view.bottom - top - margin);
    } else {
      const spaceBelow = view.bottom - anchorRect.bottom - gap - margin;
      const spaceAbove = anchorRect.top - view.top - gap - margin;
      // `prefer: 'up'` (a bubble over what it names) opens above unless there is no room there.
      const openUp = prefer === 'up' ? !(content.height > spaceAbove && spaceBelow > spaceAbove) : content.height > spaceBelow && spaceAbove > spaceBelow;
      top = openUp
        ? Math.max(view.top + margin, anchorRect.top - gap - content.height)
        : anchorRect.bottom + gap;
      maxHeight = Math.max(48, Math.min(content.height, openUp ? spaceAbove : spaceBelow));
      const panelWidth = matchWidth ? anchorRect.width : content.width;
      left = matchWidth ? anchorRect.left : (align === 'end' ? anchorRect.right - content.width : align === 'center' ? anchorRect.left + (anchorRect.width - content.width) / 2 : anchorRect.left);
      left = Math.max(view.left + margin, Math.min(left, view.right - panelWidth - margin));
      if (matchWidth) widthStyle = `width:${anchorRect.width}px;`;
    }
    setStyle(`position:fixed;top:${top - origin.y}px;left:${left - origin.x}px;right:auto;bottom:auto;${widthStyle}max-height:${maxHeight}px;overflow:auto;visibility:visible;`);
  };

  useLayoutEffect(place, [anchorEl, axis, align, prefer, gap, margin, matchWidth]);

  // Algo se movió: se vuelve a ubicar en el próximo frame (uno por frame).
  useEffect(() => {
    const task = frameTask(place);
    const later = task.schedule;
    window.addEventListener('scroll', later, { capture: true, passive: true });
    window.addEventListener('resize', later);
    const resized = new ResizeObserver(later);
    if (elRef.current) resized.observe(elRef.current);
    // A cursor-based context menu passes a virtual anchor, not an Element.
    if (anchorEl instanceof Element) resized.observe(anchorEl);
    // The room it lives in may shrink (a player shows up under the view).
    const room = elRef.current?.closest('[data-vesper-room]');
    if (room) resized.observe(room);
    return () => {
      task.cancel();
      window.removeEventListener('scroll', later, { capture: true });
      window.removeEventListener('resize', later);
      resized.disconnect();
    };
  }, [anchorEl, axis, align, prefer, gap, margin, matchWidth]);

  return <div ref={setRef} class={cls} role={role} id={id} style={style} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>{children}</div>;
}
