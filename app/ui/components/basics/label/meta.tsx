import { Label } from './Label.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { text: 'Label' },
  fields: [{ key: 'text', kind: 'text' }],
  render: p => <Label>{p.text}</Label>,
};
