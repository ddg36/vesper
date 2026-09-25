import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './item.css';

/** With `onClick` the item is a row you pick (keyboard: Tab, Enter, Space);
 *  `active` marks the selected one. A `div role="button"`, not a `<button>`,
 *  so an ItemActions button inside stays valid HTML (stopPropagation there). */
export function Item({ variant = 'default', active = false, onClick, title, draggable, onDragStart, className = '', children }: {
  variant?: 'default' | 'outline';
  active?: boolean;
  onClick?: () => void;
  title?: string;
  /** A row that can be dragged somewhere (a palette entry onto a canvas). */
  draggable?: boolean;
  onDragStart?: (e: DragEvent) => void;
  className?: string;
  children?: ComponentChildren;
}) {
  const cls = ['vesper-item', variant === 'outline' && 'vesper-item-outline', onClick && 'vesper-item-interactive', active && 'is-active', className]
    .filter(Boolean).join(' ');
  if (onClick) {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onClick();
    };
    return <div role="button" tabIndex={0} class={cls} onClick={onClick} onKeyDown={onKeyDown} title={title} aria-current={active ? 'true' : undefined} draggable={draggable} onDragStart={onDragStart}>{children}</div>;
  }
  return <div class={cls} title={title} draggable={draggable} onDragStart={onDragStart}>{children}</div>;
}

/** A list of Items (a picker, a menu): stacks them and scrolls when it
 *  grows past its height (set by the caller's class). */
export function ItemGroup({ label, className = '', children }: { label?: string; className?: string; children?: ComponentChildren }) {
  return <div role="list" aria-label={label} class={['vesper-item-group', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function ItemMedia({ icon, className = '', style }) {
  return <div class={['vesper-item-media', className].filter(Boolean).join(' ')} style={style}>{icon && <Icon name={icon} size={16}  />}</div>;
}

export function ItemContent({ children }) { return <div class="vesper-item-content">{children}</div>; }

export function ItemTitle({ children }) { return <div class="vesper-item-title">{children}</div>; }

export function ItemDescription({ children }) { return <div class="vesper-item-description">{children}</div>; }

export function ItemActions({ children }) { return <div class="vesper-item-actions">{children}</div>; }
