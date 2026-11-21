import { Badge } from './Badge.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: 'Badge', variant: 'default' },
  fields: [{ key: 'text', kind: 'text' }, { key: 'variant', kind: 'select', options: ['default', 'secondary', 'outline', 'destructive'] }],
  render: p => <Badge variant={p.variant}>{p.text}</Badge>,
};
