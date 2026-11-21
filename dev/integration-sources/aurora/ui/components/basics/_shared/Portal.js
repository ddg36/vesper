// Portal mínimo sin preact/compat (acá sólo está preact core, que no trae
// createPortal). Monta `children` en un <div> colgado directo de document.body,
// para escapar de ancestros con overflow:auto/hidden que recortarían el
// contenido (ver DropdownMenuContent portal=true).
const { useEffect, useRef } = globalThis.preactHooks;

export function Portal({ children }) {
  const containerRef = useRef(null);
  if (!containerRef.current) containerRef.current = document.createElement('div');

  useEffect(() => {
    document.body.appendChild(containerRef.current);
    return () => {
      globalThis.preact.render(null, containerRef.current);
      containerRef.current.remove();
    };
  }, []);

  useEffect(() => {
    globalThis.preact.render(children, containerRef.current);
  });

  return null;
}
