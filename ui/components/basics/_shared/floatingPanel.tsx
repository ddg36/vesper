import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState, useLayoutEffect, useRef } from 'preact/hooks';
import { Portal } from '/ui/components/basics/_shared/Portal.tsx';

// Motor de posicionamiento genérico para paneles que flotan fuera de su
// contenedor normal (dropdown-menu, flyout-menu, cualquier cosa que necesite
// escapar de un ancestro con overflow:auto/hidden). Porta a document.body,
// mide el panel YA MONTADO (no un alto/ancho estimado) y elige el lado con
// espacio real -- misma idea que calcularPosicion() del flyout de música
// (ui/modules/music/view/components/flyout-menu.js), acá generalizada para
// que la reusen otros componentes en vez de que cada uno la reimplemente.
//
// axis:
//  - 'vertical'   -- cuelga del anchor hacia abajo, voltea arriba si no
//                     entra (menús que se abren desde un trigger horizontal).
//  - 'horizontal' -- se abre a la derecha del anchor, voltea a la izquierda
//                     si no entra (submenús/carpetas en cascada).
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
// global de "cualquier panel", que termina incluyendo paneles de ramas
// hermanas sin relación).
// matchWidth (sólo eje vertical): el panel toma el ancho del anchor en vez
// del suyo propio -- Select lo necesita (su CSS no-portal usaba
// left:0;right:0 para calzar con el trigger, algo que un panel portado a
// document.body ya no hereda solo). DropdownMenu/Popover no lo usan porque
// su contenido decide su propio ancho (min-width, no "igual al trigger").
export function FloatingPanel({ anchorEl, axis = 'vertical', align = 'start', gap = 6, margin = 8, matchWidth = false, class: cls, role, panelRef, onMouseEnter, onMouseLeave, children }) {
  return <Portal>
      <FloatingPanelInner anchorEl={anchorEl} axis={axis} align={align} gap={gap} margin={margin} matchWidth={matchWidth} class={cls} role={role} panelRef={panelRef} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>
        {children}
      </FloatingPanelInner>
    </Portal>;
}

function FloatingPanelInner({ anchorEl, axis, align, gap, margin, matchWidth, class: cls, role, panelRef, onMouseEnter, onMouseLeave, children }) {
  const elRef = useRef(null);
  const setRef = node => { elRef.current = node; if (panelRef) panelRef.current = node; };
  const [style, setStyle] = useState('position:fixed;top:0;left:0;visibility:hidden;');

  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el || !anchorEl) return;
    const anchorRect = anchorEl.getBoundingClientRect();
    const contentRect = el.getBoundingClientRect();

    if (axis === 'horizontal') {
      const spaceRight = window.innerWidth - anchorRect.right - gap - margin;
      const spaceLeft = anchorRect.left - gap - margin;
      const openLeft = contentRect.width > spaceRight && spaceLeft > spaceRight;
      const left = openLeft
        ? Math.max(margin, anchorRect.left - gap - contentRect.width)
        : anchorRect.right + gap;
      const top = Math.max(margin, Math.min(anchorRect.top, window.innerHeight - contentRect.height - margin));
      // Igual que el eje vertical de abajo: si el contenido crece DESPUÉS de
      // este cálculo (ej. un sub-submenú que agrega filas) sin que cambien
      // anchorEl/axis/align, este efecto no vuelve a correr -- sin el cap
      // de alto el panel se saldría del viewport por abajo en vez de quedar
      // contenido. maxHeight nunca se pasa del espacio real hacia abajo
      // desde `top`.
      const maxHeight = Math.max(48, window.innerHeight - top - margin);
      setStyle(`position:fixed;top:${top}px;left:${left}px;max-height:${maxHeight}px;overflow:auto;visibility:visible;`);
      return;
    }

    const spaceBelow = window.innerHeight - anchorRect.bottom - gap - margin;
    const spaceAbove = anchorRect.top - gap - margin;
    const openUp = contentRect.height > spaceBelow && spaceAbove > spaceBelow;
    const top = openUp
      ? Math.max(margin, anchorRect.top - gap - contentRect.height)
      : anchorRect.bottom + gap;
    const maxHeight = Math.max(48, Math.min(contentRect.height, openUp ? spaceAbove : spaceBelow));
    const panelWidth = matchWidth ? anchorRect.width : contentRect.width;
    let left = matchWidth ? anchorRect.left : (align === 'end' ? anchorRect.right - contentRect.width : anchorRect.left);
    left = Math.max(margin, Math.min(left, window.innerWidth - panelWidth - margin));
    const widthStyle = matchWidth ? `width:${anchorRect.width}px;` : '';
    setStyle(`position:fixed;top:${top}px;left:${left}px;${widthStyle}max-height:${maxHeight}px;overflow:auto;visibility:visible;`);
  }, [anchorEl, axis, align]);

  return <div ref={setRef} class={cls} role={role} style={style} onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>{children}</div>;
}
