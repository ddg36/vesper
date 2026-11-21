import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './navigation-menu.css';
import '/ui/components/basics/_shared/floating.css';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';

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

export function NavigationMenu({ className = '', children }) {
 const [activeIndex, setActiveIndex] = useState(null);
 const rootRef = useRef(null);

 useEffect(() => {
 if (activeIndex == null) return undefined;
 function onDown(e) { if (rootRef.current &&!rootRef.current.contains(e.target) &&!(e.target as Element).closest?.('.vesper-navigation-menu-content,.vesper-dropdown-menu-content')) setActiveIndex(null); }
 document.addEventListener('mousedown', onDown);
 return () => document.removeEventListener('mousedown', onDown);
 }, [activeIndex]);

 const kids = (Array.isArray(children)? children : [children]).filter(Boolean);
 let idx = -1;
 const cloned = kids.map(child => {
 if (child?.type!== NavigationMenuItem) return child;
 idx += 1;
 const i = idx;
 return cloneElement(child, {
 active: activeIndex === i,
 onToggle: () => setActiveIndex(activeIndex === i? null : i),
 });
 });

 return <nav class={['vesper-navigation-menu', 'vesper-floating-anchor', className].filter(Boolean).join(' ')} ref={rootRef}>{cloned}</nav>;
}

export function NavigationMenuItem({ active, onToggle, children }) {
 const itemRef = useRef(null);
 const cloned = injectRecursive(children, child => {
 if (child?.type === NavigationMenuTrigger) return cloneElement(child, { onClick: onToggle, open: active });
 if (child?.type === NavigationMenuContent) return cloneElement(child, { open: active, anchorEl: itemRef.current });
 return child;
 });
 return <div class="vesper-navigation-menu-item vesper-floating-anchor" ref={itemRef}>{cloned}</div>;
}

export function NavigationMenuTrigger({ onClick, open, children }) {
 return <button type="button" class={['vesper-navigation-menu-trigger', open && 'is-open'].filter(Boolean).join(' ')} onClick={onClick} aria-expanded={open? 'true' : 'false'}>
 {children}
 <Icon name="chevronDown" size={13} class="vesper-navigation-menu-chevron" />
 </button>;
}

export function NavigationMenuContent({ open, anchorEl, className = '', children }) {
 if (!open) return null;
 const cls = ['vesper-navigation-menu-content', className].filter(Boolean).join(' ');
 if (anchorEl) {
 return <FloatingPanel anchorEl={anchorEl} axis="vertical" align="start" class={cls}>{children}</FloatingPanel>;
 }
 return <div class={cls} data-floating="false">{children}</div>;
}

export function NavigationMenuLink({ href = '#', title, description, onClick, className = '' }) {
 return <a href={href} class={['vesper-navigation-menu-link', className].filter(Boolean).join(' ')} onClick={e => { e.preventDefault(); onClick?.(); }}>
 <strong>{title}</strong>
 {description && <small>{description}</small>}
 </a>;
}
