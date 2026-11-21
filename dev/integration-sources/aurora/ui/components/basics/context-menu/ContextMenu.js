const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import {
  DropdownMenuItem as ContextMenuItem,
  DropdownMenuCheckboxItem as ContextMenuCheckboxItem,
  DropdownMenuSeparator as ContextMenuSeparator,
  DropdownMenuLabel as ContextMenuLabel,
  DropdownMenuShortcut as ContextMenuShortcut,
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

// Los items (Item/CheckboxItem/Separator/Label/Shortcut) son los MISMOS de
// DropdownMenu -- visualmente y funcionalmente idénticos acá, no hace
// falta reinventarlos. Solo el trigger (right-click en vez de click, y
// posicionado en el cursor en vez de debajo del trigger) es distinto.
export function ContextMenu({ children }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    function onDown(e) { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); }
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const cloned = injectRecursive(children, child => {
    if (child?.type === ContextMenuTrigger) {
      return cloneElement(child, {
        onContextMenu: (e) => {
          e.preventDefault();
          setPos({ x: e.clientX, y: e.clientY });
          setOpen(true);
        },
      });
    }
    if (child?.type === ContextMenuContent) return cloneElement(child, { open, pos, closeMenu: () => setOpen(false) });
    return child;
  });

  return html`<div class="au-context-menu" ref=${rootRef}>${cloned}</div>`;
}

export function ContextMenuTrigger({ onContextMenu, className = '', children }) {
  return html`<div class=${['au-context-menu-trigger', className].filter(Boolean).join(' ')} onContextMenu=${onContextMenu}>${children}</div>`;
}

export function ContextMenuContent({ open, pos, closeMenu, className = '', children }) {
  if (!open) return null;
  const cloned = injectRecursive(children, child => {
    if (child?.type === ContextMenuItem || child?.type === ContextMenuCheckboxItem) {
      return cloneElement(child, {
        onClick: () => {
          if (child.props.disabled) return;
          if (child.type === ContextMenuCheckboxItem) child.props.onCheckedChange?.(!child.props.checked);
          else child.props.onClick?.();
          closeMenu?.();
        },
      });
    }
    return child;
  });
  return html`
    <div class=${['au-dropdown-menu-content', 'au-context-menu-content', className].filter(Boolean).join(' ')} style=${`left:${pos.x}px;top:${pos.y}px;`} role="menu">
      ${cloned}
    </div>
  `;
}


export function Demo() {
  return html`
    <${ContextMenu}>
      <${ContextMenuTrigger}>
        <div class="au-context-menu-demo-area">Clic derecho acá<//>
      <//>
      <${ContextMenuContent}>
        <${ContextMenuLabel}>Acciones<//>
        <${ContextMenuSeparator} />
        <${ContextMenuItem} icon="check" onClick=${() => {}}>
          Copiar
          <${ContextMenuShortcut}>⌘C<//>
        <//>
        <${ContextMenuItem} icon="bookmark" onClick=${() => {}}>Guardar<//>
        <${ContextMenuSeparator} />
        <${ContextMenuItem} danger icon="close" onClick=${() => {}}>Eliminar<//>
      <//>
    <//>
  `;
}
