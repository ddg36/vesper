const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.js';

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

export function DropdownMenu({ open, onOpenChange, children }) {
  const [internal, setInternal] = useState(false);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : internal;
  const rootRef = useRef(null);

  function setOpen(next) {
    if (!controlled) setInternal(next);
    onOpenChange?.(next);
  }

  useEffect(() => {
    if (!isOpen) return undefined;
    // portal=true saca el contenido de acá adentro (va a document.body), así
    // que "afuera" no puede ser sólo "no está dentro de rootRef" -- un click
    // en espacio no interactivo del panel portado (entre items, sobre un
    // label) se leería como click afuera y cerraría de golpe.
    function onDown(e) {
      if (rootRef.current?.contains(e.target)) return;
      if (e.target.closest?.('.au-dropdown-menu-content')) return;
      setOpen(false);
    }
    function onKey(e) { if (e.key === 'Escape') setOpen(false); }
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen]);

  const cloned = injectRecursive(children, child => {
    if (child?.type === DropdownMenuTrigger) return cloneElement(child, { onClick: () => setOpen(!isOpen), open: isOpen });
    if (child?.type === DropdownMenuContent) return cloneElement(child, { open: isOpen, closeMenu: () => setOpen(false), anchorEl: rootRef.current });
    return child;
  });

  return html`<div class="au-dropdown-menu" ref=${rootRef} data-state=${isOpen ? 'open' : 'closed'}>${cloned}</div>`;
}

export function DropdownMenuTrigger({ onClick, open, className = '', children }) {
  return html`<span class=${['au-dropdown-menu-trigger', className].filter(Boolean).join(' ')} onClick=${onClick} aria-expanded=${open ? 'true' : 'false'}>${children}</span>`;
}

// portal=true (default) saca el contenido de su contenedor normal y lo
// cuelga de document.body -- así nunca se corta contra ningún borde: ni un
// ancestro con overflow:auto/hidden (ej: la fila de Breadcrumb, que
// scrollea horizontal y por eso mismo recorta cualquier hijo absolute sin
// importar su z-index -- overflow-x:auto fuerza overflow-y a auto también,
// no hay forma de pedir "recortá sólo en x"), ni el borde del viewport
// (FloatingPanel voltea arriba/abajo según haya espacio real, ver
// conversación -- antes esto era opt-in y sólo Breadcrumb lo usaba; los
// otros ~50 usos podían recortarse contra la pantalla sin que nadie lo
// notara hasta que el trigger terminaba cerca de un borde). portal={false}
// como escape hatch si alguna vez hace falta el comportamiento viejo.
// anchorEl lo inyecta DropdownMenu (es el nodo .au-dropdown-menu),
// position:fixed se calcula desde su rect.
export function DropdownMenuContent({ open, closeMenu, align = 'start', className = '', children, portal = true, anchorEl }) {
  if (!open) return null;
  const cloned = injectRecursive(children, child => {
    if (child?.type === DropdownMenuItem || child?.type === DropdownMenuCheckboxItem) {
      return cloneElement(child, {
        onClick: (e) => {
          if (child.props.disabled) return;
          if (child.type === DropdownMenuCheckboxItem) child.props.onCheckedChange?.(!child.props.checked);
          else child.props.onClick?.(e);
          closeMenu?.();
        },
      });
    }
    return child;
  });
  const cls = ['au-dropdown-menu-content', `au-dropdown-menu-align-${align}`, className].filter(Boolean).join(' ');

  if (portal && anchorEl) {
    return html`<${FloatingPanel} anchorEl=${anchorEl} axis="vertical" align=${align} class=${cls} role="menu">${cloned}<//>`;
  }

  return html`<div class=${cls} role="menu">${cloned}</div>`;
}

export function DropdownMenuLabel({ className = '', children }) {
  return html`<div class=${['au-dropdown-menu-label', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function DropdownMenuSeparator() {
  return html`<div class="au-dropdown-menu-separator"></div>`;
}

export function DropdownMenuShortcut({ children }) {
  return html`<span class="au-dropdown-menu-shortcut">${children}</span>`;
}

export function DropdownMenuItem({ onClick, disabled, danger, icon, className = '', children }) {
  const cls = ['au-dropdown-menu-item', danger && 'is-danger', className].filter(Boolean).join(' ');
  return html`
    <div class=${cls} role="menuitem" aria-disabled=${disabled ? 'true' : undefined} onClick=${disabled ? undefined : onClick}>
      ${icon && html`<${Icon} name=${icon} size=${14} class="au-dropdown-menu-item-icon" />`}
      ${children}
    </div>
  `;
}

export function DropdownMenuCheckboxItem({ checked, onCheckedChange, onClick, disabled, className = '', children }) {
  const cls = ['au-dropdown-menu-item', 'au-dropdown-menu-checkbox-item', className].filter(Boolean).join(' ');
  return html`
    <div class=${cls} role="menuitemcheckbox" aria-checked=${checked ? 'true' : 'false'} aria-disabled=${disabled ? 'true' : undefined} onClick=${disabled ? undefined : onClick}>
      <span class="au-dropdown-menu-item-check">${checked && html`<${Icon} name="check" size=${13} />`}</span>
      ${children}
    </div>
  `;
}

// Submenú que se despliega al lado (como una carpeta que abre su contenido)
// -- misma idea que los paneles en cascada del flyout de música, pero acá
// sin cadena: cada Sub es independiente y se abre/cierra solo. Los items
// que terminan adentro (DropdownMenuItem/CheckboxItem, a cualquier
// profundidad) ya quedan wireados por el injectRecursive del
// DropdownMenuContent de arriba -- clickear cualquiera cierra todo el menú.
export function DropdownMenuSub({ children }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const closeTimerRef = useRef(null);

  const cancelClose = () => {
    if (closeTimerRef.current) { clearTimeout(closeTimerRef.current); closeTimerRef.current = null; }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => setOpen(false), 200);
  };
  useEffect(() => () => cancelClose(), []);

  const cloned = injectRecursive(children, child => {
    if (child?.type === DropdownMenuSubTrigger) {
      return cloneElement(child, {
        open,
        onMouseEnter: () => { cancelClose(); setOpen(true); },
        onMouseLeave: scheduleClose,
        onClick: () => setOpen(o => !o),
      });
    }
    if (child?.type === DropdownMenuSubContent) {
      return cloneElement(child, { open, anchorEl: rootRef.current, onMouseEnter: cancelClose, onMouseLeave: scheduleClose });
    }
    return child;
  });

  return html`<div class="au-dropdown-menu-sub" ref=${rootRef}>${cloned}</div>`;
}

export function DropdownMenuSubTrigger({ icon, disabled, className = '', children, open, onMouseEnter, onMouseLeave, onClick }) {
  const cls = ['au-dropdown-menu-item', 'au-dropdown-menu-sub-trigger', open && 'is-open', className].filter(Boolean).join(' ');
  return html`
    <div
      class=${cls}
      role="menuitem"
      aria-haspopup="true"
      aria-expanded=${open ? 'true' : 'false'}
      aria-disabled=${disabled ? 'true' : undefined}
      onMouseEnter=${disabled ? undefined : onMouseEnter}
      onMouseLeave=${disabled ? undefined : onMouseLeave}
      onClick=${disabled ? undefined : onClick}
    >
      ${icon && html`<${Icon} name=${icon} size=${14} class="au-dropdown-menu-item-icon" />`}
      ${children}
      <${Icon} name="chevronRight" size=${14} class="au-dropdown-menu-sub-arrow" />
    </div>
  `;
}

// Ya viene pre-wireado (ver comentario de DropdownMenuSub) -- acá solo
// posiciona y porta, con el mismo FloatingPanel pero en eje horizontal
// (abre a la derecha del trigger, voltea a la izquierda si no entra).
export function DropdownMenuSubContent({ open, anchorEl, className = '', children, onMouseEnter, onMouseLeave }) {
  if (!open || !anchorEl) return null;
  const cls = ['au-dropdown-menu-content', 'au-dropdown-menu-sub-content', className].filter(Boolean).join(' ');
  return html`
    <${FloatingPanel} anchorEl=${anchorEl} axis="horizontal" gap=${2} class=${cls} role="menu" onMouseEnter=${onMouseEnter} onMouseLeave=${onMouseLeave}>
      ${children}
    <//>
  `;
}


import { Button } from '/ui/components/basics/button/Button.js';

export function Demo() {
  const [showBar, setShowBar] = useState(true);
  const [showPanel, setShowPanel] = useState(false);

  return html`
    <${DropdownMenu}>
      <${DropdownMenuTrigger}>
        <${Button} variant="outline">Abrir menú<//>
      <//>
      <${DropdownMenuContent}>
        <${DropdownMenuLabel}>Mi cuenta<//>
        <${DropdownMenuSeparator} />
        <${DropdownMenuItem} icon="check" onClick=${() => {}}>
          Perfil
          <${DropdownMenuShortcut}>⌘P<//>
        <//>
        <${DropdownMenuItem} icon="bookmark" onClick=${() => {}}>Guardados<//>
        <${DropdownMenuSeparator} />
        <${DropdownMenuSub}>
          <${DropdownMenuSubTrigger} icon="folder">Proyectos<//>
          <${DropdownMenuSubContent}>
            <${DropdownMenuItem} icon="folder" onClick=${() => {}}>Aurora<//>
            <${DropdownMenuSub}>
              <${DropdownMenuSubTrigger} icon="folder">Labs<//>
              <${DropdownMenuSubContent}>
                <${DropdownMenuItem} onClick=${() => {}}>component-preview<//>
                <${DropdownMenuItem} onClick=${() => {}}>style-builder<//>
              <//>
            <//>
            <${DropdownMenuItem} icon="folder" onClick=${() => {}}>Archivados<//>
          <//>
        <//>
        <${DropdownMenuSeparator} />
        <${DropdownMenuCheckboxItem} checked=${showBar} onCheckedChange=${setShowBar}>Mostrar barra<//>
        <${DropdownMenuCheckboxItem} checked=${showPanel} onCheckedChange=${setShowPanel}>Mostrar panel<//>
        <${DropdownMenuSeparator} />
        <${DropdownMenuItem} danger icon="close" onClick=${() => {}}>Eliminar cuenta<//>
      <//>
    <//>
  `;
}
