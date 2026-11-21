import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import './context-menu.css';
import '/ui/components/basics/_shared/floating.css';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';
import { DropdownMenuItem as ContextMenuItem, DropdownMenuCheckboxItem as ContextMenuCheckboxItem, DropdownMenuRadioItem as ContextMenuRadioItem } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';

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

export function ContextMenu({ children }) {
 const [open, setOpen] = useState(false);
 const [pos, setPos] = useState({ x: 0, y: 0 });
 const rootRef = useRef(null);

 useEffect(() => {
 if (!open) return undefined;
 function onDown(e) { if (rootRef.current &&!rootRef.current.contains(e.target) &&!(e.target as Element).closest?.('.vesper-context-menu-content,.vesper-dropdown-menu-content')) setOpen(false); }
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
 onKeyDown: (e) => {
 if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
 e.preventDefault();
 const anchor = e.target instanceof Element ? e.target : e.currentTarget;
 const rect = anchor.getBoundingClientRect();
 setPos({ x: rect.left, y: rect.bottom });
 setOpen(true);
 },
 });
 }
 if (child?.type === ContextMenuContent) return cloneElement(child, { open, pos, closeMenu: () => setOpen(false) });
 return child;
 });

 return <div class="vesper-context-menu vesper-floating-anchor" ref={rootRef}>{cloned}</div>;
}

export function ContextMenuTrigger({ onContextMenu, onKeyDown, className = '', children }) {
 return <div class={['vesper-context-menu-trigger', 'vesper-floating-anchor', className].filter(Boolean).join(' ')} onContextMenu={onContextMenu} onKeyDown={onKeyDown}>{children}</div>;
}

export function ContextMenuContent({ open, pos, closeMenu, className = '', children }) {
 if (!open) return null;
 const cloned = injectRecursive(children, child => {
 if (child?.type === ContextMenuItem || child?.type === ContextMenuCheckboxItem || child?.type === ContextMenuRadioItem) {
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
 const cls = ['vesper-dropdown-menu-content', 'vesper-context-menu-content', className].filter(Boolean).join(' ');
 // Anchor virtual en la posición del cursor -> FloatingPanel hace flip/shift para no salirse de viewport/room
 const virtualAnchor = {
 isConnected: true,
 getBoundingClientRect: () => ({ x: pos.x, y: pos.y, left: pos.x, top: pos.y, right: pos.x, bottom: pos.y, width: 0, height: 0 }),
 } as unknown as Element;
 return <FloatingPanel anchorEl={virtualAnchor} axis="vertical" align="start" class={cls} role="menu">{cloned}</FloatingPanel>;
}
