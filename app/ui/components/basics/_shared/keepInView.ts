// For small absolutely-positioned bits that sit next to their anchor (a
// slider's value, a tooltip): when the side they sit on runs out of room in
// the viewport or a clipping ancestor, they flip to the other side
// (`data-flip`, the component's CSS swaps top/bottom) and slide sideways back
// inside (`--vesper-fit-x`, applied through the `translate` property so it
// adds to whatever `transform` the component animates). Panels that must
// escape their container use FloatingPanel instead.

type Box = { top: number; left: number; right: number; bottom: number };

function visibleBox(el: Element): Box {
  const box = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(p);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const r = p.getBoundingClientRect();
    box.top = Math.max(box.top, r.top);
    box.left = Math.max(box.left, r.left);
    box.right = Math.min(box.right, r.right);
    box.bottom = Math.min(box.bottom, r.bottom);
  }
  return box;
}

export function keepInView(el: HTMLElement | null, margin = 4) {
  if (!el) return;
  el.removeAttribute('data-flip');
  el.style.removeProperty('--vesper-fit-x');
  const box = visibleBox(el);
  const out = (r: DOMRect) => Math.max(0, box.top + margin - r.top) + Math.max(0, r.bottom - box.bottom + margin);
  const r = el.getBoundingClientRect();
  if (out(r) > 0) {
    el.setAttribute('data-flip', '');
    if (out(el.getBoundingClientRect()) >= out(r)) el.removeAttribute('data-flip');
  }
  const shift = Math.max(0, box.left + margin - r.left) - Math.max(0, r.right - box.right + margin);
  if (shift) el.style.setProperty('--vesper-fit-x', `${shift}px`);
}
