import { Kbd } from './Kbd.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: 'Ctrl' },
  fields: [{ key: 'text', kind: 'text' }],
  render: p => <Kbd>{p.text}</Kbd>,
};
