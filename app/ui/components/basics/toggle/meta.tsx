import { Toggle } from './Toggle.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: 'Toggle', pressed: false, variant: 'default' },
  fields: [{ key: 'text', kind: 'text' }, { key: 'pressed', kind: 'bool' }, { key: 'variant', kind: 'select', options: ['default', 'outline'] }],
  render: p => <Toggle pressed={p.pressed} variant={p.variant}>{p.text}</Toggle>,
};
