import { Button } from './Button.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: 'Button', icon: '', variant: 'default', size: 'default', disabled: false },
  fields: [{ key: 'text', kind: 'text' }, { key: 'icon', kind: 'text' }, { key: 'variant', kind: 'select', options: ['default', 'primary', 'ghost', 'destructive'] },
    { key: 'size', kind: 'select', options: ['default', 'sm'] }, { key: 'disabled', kind: 'bool' }],
  render: p => <Button variant={p.variant === 'default' ? undefined : p.variant} size={p.size === 'sm' ? 'sm' : undefined} icon={p.icon || undefined} disabled={p.disabled}>{p.text}</Button>,
};
