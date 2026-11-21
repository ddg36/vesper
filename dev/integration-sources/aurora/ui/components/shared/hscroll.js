// AURORA/HSCROLL — Convierte cualquier elemento `.aurora-hscroll` en un
// rail horizontal accionable con la rueda del ratón. Sin esto, `overflow-x:
// auto` sólo habilita la barra (que ocultamos por CSS), pero el wheel del
// ratón manda `deltaY` y el navegador intenta scrollear la página vertical
// en lugar de la fila horizontal. Esta instalación global reescribe el gesto
// una sola vez para todo el árbol de la UI, así cualquier componente que
// agregue `.aurora-hscroll` (toolbars de bloques, chips, carruseles) hereda
// el comportamiento sin cablear nada más.
//
// Reglas de convivencia:
// - Sólo actúa si el target está dentro de un `.aurora-hscroll`.
// - Respeta `defaultPrevented` (otro handler más específico ganó).
// - Si el rail ya está en el tope/final y el gesto sigue en la misma
//   dirección, deja pasar el evento para que la página scrollee: no
//   secuestra al usuario cuando llega al borde.
// - Si no hay overflow horizontal (scrollWidth === clientWidth), no toca
//   nada.

let installed = false;

export function installHScroll() {
  if (installed || typeof document === 'undefined') return;
  installed = true;

  const onWheel = (e) => {
    if (e.defaultPrevented) return;
    if (e.ctrlKey) return; // zoom con Ctrl+rueda: no lo pisamos
    const el = e.target?.closest?.('.aurora-hscroll');
    if (!el) return;
    const dy = Number(e.deltaY) || 0;
    const dx = Number(e.deltaX) || 0;
    // Trackpad moderno manda deltaX cuando el gesto es horizontal; en ese
    // caso respetamos el eje que ya viene. Con rueda de ratón clásica sólo
    // llega deltaY, así que lo reusamos como scroll horizontal.
    const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
    if (!delta) return;
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 0) return;
    const atStart = el.scrollLeft <= 0;
    const atEnd = el.scrollLeft >= max - 1;
    if ((delta < 0 && atStart) || (delta > 0 && atEnd)) return;
    e.preventDefault();
    el.scrollLeft += delta;
  };

  // passive:false es obligatorio para poder llamar preventDefault. Si fuera
  // passive, el navegador ignoraría el preventDefault y el gesto seguiría
  // scrolleando la página además del rail.
  document.addEventListener('wheel', onWheel, { passive: false, capture: false });
}
