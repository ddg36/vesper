import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './item.css';

/** With `onClick` the item is a row you pick (keyboard: Tab, Enter, Space);
 *  `active` marks the selected one. A `div role="button"`, not a `<button>`,
 *  so an ItemActions button inside stays valid HTML (stopPropagation there). */
export function Item({ variant = 'default', density = 'normal', active = false, muted = false, onClick, onDoubleClick, onHover, title, draggable, onDragStart, onDragOver, onDragEnter, onDragLeave, onDrop, onDragEnd, className = '', children }: {
  variant?: 'default' | 'outline';
  density?: 'normal' | 'compact';
  active?: boolean;
  muted?: boolean;
  onClick?: (event?: MouseEvent) => void;
  onDoubleClick?: (event: MouseEvent) => void;
  /** Pointer over it or keyboard focus on it (true), and gone (false). */
  onHover?: (on: boolean) => void;
  title?: string;
  /** A row that can be dragged somewhere (a palette entry onto a canvas). */
  draggable?: boolean;
  onDragStart?: (e: DragEvent) => void;
  onDragOver?: (e: DragEvent) => void;
  onDragEnter?: (e: DragEvent) => void;
  onDragLeave?: (e: DragEvent) => void;
  onDrop?: (e: DragEvent) => void;
  onDragEnd?: (e: DragEvent) => void;
  className?: string;
  children?: ComponentChildren;
}) {
  const hover = onHover ? { onMouseEnter: () => onHover(true), onMouseLeave: () => onHover(false), onFocus: () => onHover(true), onBlur: () => onHover(false) } : {};
  const cls = ['vesper-item', variant === 'outline' && 'vesper-item-outline', density === 'compact' && 'is-compact', onClick && 'vesper-item-interactive', active && 'is-active', muted && 'is-muted', className]
    .filter(Boolean).join(' ');
  const dragEvents = { onDragStart, onDragOver, onDragEnter, onDragLeave, onDrop, onDragEnd };
  if (onClick) {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onClick();
    };
    return <div role="button" tabIndex={0} class={cls} onClick={onClick} onDblClick={onDoubleClick} onKeyDown={onKeyDown} title={title} aria-current={active ? 'true' : undefined} draggable={draggable} {...dragEvents} {...hover}>{children}</div>;
  }
  return <div class={cls} title={title} draggable={draggable} {...dragEvents} {...hover}>{children}</div>;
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
