import { Avatar, AvatarFallback } from './Avatar.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: 'AB', shape: 'circle' },
  fields: [{ key: 'text', kind: 'text' }, { key: 'shape', kind: 'select', options: ['circle', 'square'] }],
  render: p => <Avatar shape={p.shape}><AvatarFallback>{p.text}</AvatarFallback></Avatar>,
};
