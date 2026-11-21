const { useEffect } = globalThis.preactHooks;

// Propio de basics/ -- misma idea que existía en shared/iconButton.js
// (código viejo, se va), reescrito acá para no depender de eso.
export function useWheelHorizontalScroll(ref) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (e.deltaY === 0) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [ref]);
}
