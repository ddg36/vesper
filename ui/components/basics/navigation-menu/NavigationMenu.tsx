import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './navigation-menu.css';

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

// Barra de nav con items que despliegan un panel al hacer hover (como un
// menú de sitio real, ej. "Productos" con una grilla de links). Un solo
// item abierto a la vez -- mismo patrón hover-switch que Menubar.
export function NavigationMenu({ className = '', children }) {
  const [activeIndex, setActiveIndex] = useState(null);
  const rootRef = useRef(null);

  useEffect(() => {
    if (activeIndex == null) return undefined;
    function onDown(e) { if (rootRef.current && !rootRef.current.contains(e.target)) setActiveIndex(null); }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [activeIndex]);

  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  let idx = -1;
  const cloned = kids.map(child => {
    if (child?.type !== NavigationMenuItem) return child;
    idx += 1;
    const i = idx;
    return cloneElement(child, {
      active: activeIndex === i,
      onToggle: () => setActiveIndex(activeIndex === i ? null : i),
    });
  });

  return <nav class={['vesper-navigation-menu', className].filter(Boolean).join(' ')} ref={rootRef}>{cloned}</nav>;
}

export function NavigationMenuItem({ active, onToggle, children }) {
  const cloned = injectRecursive(children, child => {
    if (child?.type === NavigationMenuTrigger) return cloneElement(child, { onClick: onToggle, open: active });
    if (child?.type === NavigationMenuContent) return cloneElement(child, { open: active });
    return child;
  });
  return <div class="vesper-navigation-menu-item">{cloned}</div>;
}

export function NavigationMenuTrigger({ onClick, open, children }) {
  return <button type="button" class={['vesper-navigation-menu-trigger', open && 'is-open'].filter(Boolean).join(' ')} onClick={onClick} aria-expanded={open ? 'true' : 'false'}>
      {children}
      <Icon name="chevronDown" size={13} class="vesper-navigation-menu-chevron"  />
    </button>;
}

export function NavigationMenuContent({ open, className = '', children }) {
  if (!open) return null;
  return <div class={['vesper-navigation-menu-content', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function NavigationMenuLink({ href = '#', title, description, onClick, className = '' }) {
  return <a href={href} class={['vesper-navigation-menu-link', className].filter(Boolean).join(' ')} onClick={e => { e.preventDefault(); onClick?.(); }}>
      <strong>{title}</strong>
      {description && <small>{description}</small>}
    </a>
  ;
}
