import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './badge.css';

/** `onRemove` makes it a chip with a small remove button (`removeLabel`
 *  for screen readers). */
export function Badge({ variant = 'default', className = '', onRemove, removeLabel = 'Remove', children }: {
  variant?: string; className?: string; onRemove?: () => void; removeLabel?: string; children?: ComponentChildren;
}) {
  const cls = ['vesper-badge', `vesper-badge-${variant}`, onRemove && 'vesper-badge-removable', className].filter(Boolean).join(' ');
  return <span class={cls}>
      {children}
      {onRemove && <button type="button" class="vesper-badge-remove" onClick={onRemove} aria-label={removeLabel} title={removeLabel}><Icon name="close" size={11} /></button>}
    </span>;
}
