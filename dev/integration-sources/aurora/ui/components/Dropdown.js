const { html } = globalThis;
const { useEffect, useRef } = globalThis.preactHooks;

// anchorRef: el trigger que abre el dropdown (ej. el boton toggle) -- un
// click ahi NO cuenta como "afuera" (si no, el propio toggle lo cerraria y
// reabriria en el mismo click, peleando con su propio onClick).
export function Dropdown({ open, class: extraClass, role, 'aria-label': ariaLabel, anchorRef, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open || !onClose) return;
    const onDown = (e) => {
      if (ref.current?.contains(e.target) || anchorRef?.current?.contains(e.target)) return;
      onClose();
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open, onClose]);

  if (!open) return null;
  const cls = 'au-dropdown absolute left-0 right-0 top-full mt-1 z-30 overflow-hidden'
    + (extraClass ? ` ${extraClass}` : '');
  return html`
    <div ref=${ref} class=${cls} role=${role} aria-label=${ariaLabel}>
      ${children}
    </div>
  `;
}

export function DropdownItem({ onClick, onMouseEnter, onAuxClick, active, class: extraClass, children }) {
  const cls = 'au-dropdown-item block w-full px-3.5 py-2 text-left text-xs transition-colors'
    + (active ? ' is-active' : '') + (extraClass ? ` ${extraClass}` : '');
  return html`
    <button
      type="button"
      role="option"
      aria-selected=${active ? 'true' : 'false'}
      class=${cls}
      onClick=${onClick}
      onMouseEnter=${onMouseEnter}
      onAuxClick=${onAuxClick}
    >
      ${children}
    </button>
  `;
}
