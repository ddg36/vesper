const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import {
  DropdownMenuItem as MenubarItem,
  DropdownMenuCheckboxItem as MenubarCheckboxItem,
  DropdownMenuSeparator as MenubarSeparator,
  DropdownMenuShortcut as MenubarShortcut,
} from '/ui/components/basics/dropdown-menu/DropdownMenu.js';

function injectRecursive(node, mapFn) {
  if (node == null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(n => injectRecursive(n, mapFn));
  let current = mapFn(node) ?? node;
  if (current.props?.children != null) {
    const newChildren = injectRecursive(current.props.children, mapFn);
    if (newChildren !== current.props.children) current = cloneElement(current, { children: newChildren });
  }
  return current;
}

// Items reusados de DropdownMenu (mismos, no reinventados). Lo propio de
// Menubar: una fila de triggers donde solo uno está abierto a la vez, y
// pasar el mouse sobre otro trigger mientras hay uno abierto lo cambia
// directo (sin necesidad de un segundo click).
export function Menubar({ className = '', children }) {
  const [activeIndex, setActiveIndex] = useState(null);
  const rootRef = useRef(null);
  const anyOpen = activeIndex !== null;

  useEffect(() => {
    if (!anyOpen) return undefined;
    function onDown(e) { if (rootRef.current && !rootRef.current.contains(e.target)) setActiveIndex(null); }
    function onKey(e) { if (e.key === 'Escape') setActiveIndex(null); }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [anyOpen]);

  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  let idx = -1;
  const cloned = kids.map(child => {
    if (child?.type !== MenubarMenu) return child;
    idx += 1;
    const i = idx;
    return cloneElement(child, {
      active: activeIndex === i,
      onOpenChange: (next) => setActiveIndex(next ? i : null),
      onHoverActivate: () => { if (anyOpen) setActiveIndex(i); },
    });
  });

  return html`<div class=${['au-menubar', className].filter(Boolean).join(' ')} ref=${rootRef} role="menubar">${cloned}</div>`;
}

export function MenubarMenu({ active, onOpenChange, onHoverActivate, children }) {
  const cloned = injectRecursive(children, child => {
    if (child?.type === MenubarTrigger) {
      return cloneElement(child, { onClick: () => onOpenChange?.(!active), onMouseEnter: onHoverActivate, open: active });
    }
    if (child?.type === MenubarContent) return cloneElement(child, { open: active, closeMenu: () => onOpenChange?.(false) });
    return child;
  });
  return html`<div class="au-menubar-menu">${cloned}</div>`;
}

export function MenubarTrigger({ onClick, onMouseEnter, open, className = '', children }) {
  return html`
    <button type="button" class=${['au-menubar-trigger', open && 'is-open', className].filter(Boolean).join(' ')} onClick=${onClick} onMouseEnter=${onMouseEnter} aria-expanded=${open ? 'true' : 'false'}>
      ${children}
    </button>
  `;
}

export function MenubarContent({ open, closeMenu, children }) {
  if (!open) return null;
  const cloned = injectRecursive(children, child => {
    if (child?.type === MenubarItem || child?.type === MenubarCheckboxItem) {
      return cloneElement(child, {
        onClick: () => {
          if (child.props.disabled) return;
          if (child.type === MenubarCheckboxItem) child.props.onCheckedChange?.(!child.props.checked);
          else child.props.onClick?.();
          closeMenu?.();
        },
      });
    }
    return child;
  });
  return html`<div class="au-dropdown-menu-content au-menubar-content" role="menu">${cloned}</div>`;
}


export function Demo() {
  const [autoSave, setAutoSave] = useState(true);

  return html`
    <${Menubar}>
      <${MenubarMenu}>
        <${MenubarTrigger}>Archivo<//>
        <${MenubarContent}>
          <${MenubarItem} onClick=${() => {}}>
            Nuevo
            <${MenubarShortcut}>⌘N<//>
          <//>
          <${MenubarItem} onClick=${() => {}}>Abrir...<//>
          <${MenubarSeparator} />
          <${MenubarCheckboxItem} checked=${autoSave} onCheckedChange=${setAutoSave}>Autoguardado<//>
        <//>
      <//>
      <${MenubarMenu}>
        <${MenubarTrigger}>Editar<//>
        <${MenubarContent}>
          <${MenubarItem} onClick=${() => {}}>
            Deshacer
            <${MenubarShortcut}>⌘Z<//>
          <//>
          <${MenubarItem} onClick=${() => {}}>Rehacer<//>
        <//>
      <//>
      <${MenubarMenu}>
        <${MenubarTrigger}>Ver<//>
        <${MenubarContent}>
          <${MenubarItem} onClick=${() => {}}>Pantalla completa<//>
        <//>
      <//>
    <//>
  `;
}
