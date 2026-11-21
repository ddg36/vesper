import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import './menubar.css';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';
import '/ui/components/basics/_shared/floating.css';
import { DropdownMenuItem as MenubarItem, DropdownMenuCheckboxItem as MenubarCheckboxItem } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';

function injectRecursive(node, mapFn) {
 if (node == null || typeof node!== 'object') return node;
 if (Array.isArray(node)) return node.map(n => injectRecursive(n, mapFn));
 let current = mapFn(node)?? node;
 if (current.props?.children!= null) {
 const newChildren = injectRecursive(current.props.children, mapFn);
 if (newChildren!== current.props.children) current = cloneElement(current, { children: newChildren });
 }
 return current;
}

// Menubar: fila de triggers donde solo uno está abierto a la vez.
// FIX: ahora usa Portal + FloatingPanel (igual que DropdownMenu) para escapar
// de ancestros con overflow:auto/hidden (ej: vesper-note-bar Row scroll).
// Antes: vesper-menubar-content era position:absolute dentro de relative y
// quedaba recortado detrás del bloque de texto, z-index no servía.
export function Menubar({ className = '', children }) {
 const [activeIndex, setActiveIndex] = useState(null);
 const rootRef = useRef(null);
 const anyOpen = activeIndex!== null;

 useEffect(() => {
 if (!anyOpen) return undefined;
 function onDown(e) { if (rootRef.current &&!rootRef.current.contains(e.target) &&!(e.target as Element).closest?.('.vesper-menubar-content,.vesper-dropdown-menu-content')) setActiveIndex(null); }
 function onKey(e) { if (e.key === 'Escape') setActiveIndex(null); }
 document.addEventListener('mousedown', onDown);
 document.addEventListener('keydown', onKey);
 return () => {
 document.removeEventListener('mousedown', onDown);
 document.removeEventListener('keydown', onKey);
 };
 }, [anyOpen]);

 const kids = (Array.isArray(children)? children : [children]).filter(Boolean);
 let idx = -1;
 const cloned = kids.map(child => {
 if (child?.type!== MenubarMenu) return child;
 idx += 1;
 const i = idx;
 return cloneElement(child, {
 active: activeIndex === i,
 onOpenChange: (next) => setActiveIndex(next? i : null),
 onHoverActivate: () => { if (anyOpen) setActiveIndex(i); },
 });
 });

 return <div class={['vesper-menubar', 'vesper-floating-anchor', className].filter(Boolean).join(' ')} ref={rootRef} role="menubar">{cloned}</div>;
}

export function MenubarMenu({ active, onOpenChange, onHoverActivate, children }) {
 const menuRef = useRef(null);
 const cloned = injectRecursive(children, child => {
 if (child?.type === MenubarTrigger) {
 return cloneElement(child, { onClick: () => onOpenChange?.(!active), onMouseEnter: onHoverActivate, open: active });
 }
 if (child?.type === MenubarContent) return cloneElement(child, { open: active, closeMenu: () => onOpenChange?.(false), anchorEl: menuRef.current });
 return child;
 });
 return <div class="vesper-menubar-menu vesper-floating-anchor" ref={menuRef}>{cloned}</div>;
}

export function MenubarTrigger({ onClick, onMouseEnter, open, className = '', children }) {
 return <button type="button" class={['vesper-menubar-trigger', open && 'is-open', className].filter(Boolean).join(' ')} onClick={onClick} onMouseEnter={onMouseEnter} aria-expanded={open? 'true' : 'false'}>
 {children}
 </button>;
}

export function MenubarContent({ open, closeMenu, anchorEl, portal = true, className = '', children }) {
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
 const cls = ['vesper-dropdown-menu-content', 'vesper-menubar-content', className].filter(Boolean).join(' ');

 // Portal + FloatingPanel: escapa de overflow:hidden/auto, flip arriba/abajo
 if (portal && anchorEl) {
 return <FloatingPanel anchorEl={anchorEl} axis="vertical" align="start" class={cls} role="menu">{cloned}</FloatingPanel>;
 }

 // Fallback sin portal (por compatibilidad)
 return <div class={cls} role="menu" data-floating="false">{cloned}</div>;
}
