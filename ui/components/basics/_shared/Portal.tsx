// Portal mínimo sin preact/compat (acá sólo está preact core, que no trae
// createPortal). Monta `children` en un <div> colgado directo de document.body,
// para escapar de ancestros con overflow:auto/hidden que recortarían el
// contenido (ver DropdownMenuContent portal=true).
import { useEffect, useRef } from 'preact/hooks';
import { render } from 'preact';

export function Portal({ children }) {
  const containerRef = useRef(null);
  if (!containerRef.current) containerRef.current = document.createElement('div');

  useEffect(() => {
    document.body.appendChild(containerRef.current);
    return () => {
      render(null, containerRef.current);
      containerRef.current.remove();
    };
  }, []);

  useEffect(() => {
    render(children, containerRef.current);
  });

  return null;
}
