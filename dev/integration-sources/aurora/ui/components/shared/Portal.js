const { useLayoutEffect } = globalThis.preactHooks;
const html = (...args) => globalThis.html(...args);

// Renderiza `children` dentro de un nodo DOM existente en otra parte del
// arbol (identificado por id), sin desmontar/remontar en cada render -- el
// mismo componente/estado sigue vivo, solo cambia donde aparece visualmente.
export function Portal({ target, children }) {
  useLayoutEffect(() => {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (el) preact.render(html`<${preact.Fragment}>${children}<//>`, el);
  });
  useLayoutEffect(() => () => {
    const el = typeof target === 'string' ? document.getElementById(target) : target;
    if (el) preact.render(null, el);
  }, [target]);
  return null;
}
