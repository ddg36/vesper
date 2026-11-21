// Portal mínimo sin preact/compat (acá sólo está preact core, que no trae
// createPortal). Monta `children` fuera de su árbol, para escapar de
// ancestros con overflow:auto/hidden que recortarían el contenido (ver
// DropdownMenuContent portal=true).
//
// Dónde: en la habitación más cercana a `from` (una caja de layout con
// `contain`) o en el área con tema propio (`data-theme-mode` / `data-skin`,
// p. ej. la galería del UI Studio); si no hay, en document.body. Así lo que
// flota conserva el día / noche, la skin y el acento de su área. El div que
// monta es `display: contents`: no tiene caja propia, así que nunca ocupa
// lugar (ni suma un gap) en el flex donde cae.
import { useEffect, useRef } from 'preact/hooks';
import { render } from 'preact';

const HOSTS = '[data-vesper-room], [data-theme-mode], [data-skin]';

/** Where what floats from `from` mounts (see above). */
export function portalHost(from?: Element | null): HTMLElement {
  // Context menus use a virtual cursor anchor (getBoundingClientRect only),
  // not a DOM Element. It has no .closest() and must portal to body.
  const found = from && typeof from.closest === 'function' ? from.closest<HTMLElement>(HOSTS) : null;
  return found && found !== document.documentElement ? found : document.body;
}

export function Portal({ from, children }: { from?: Element | null; children?: any }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  if (!containerRef.current) {
    containerRef.current = document.createElement('div');
    containerRef.current.style.display = 'contents';
  }

  useEffect(() => {
    portalHost(from).appendChild(containerRef.current!);
    return () => {
      render(null, containerRef.current!);
      containerRef.current!.remove();
    };
  }, []);

  useEffect(() => {
    render(children, containerRef.current!);
  });

  return null;
}
