import { Separator } from './Separator.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { orientation: 'horizontal', label: '' },
  fields: [{ key: 'orientation', kind: 'select', options: ['horizontal', 'vertical'] }, { key: 'label', kind: 'text' }],
  render: p => <Separator orientation={p.orientation} label={p.label || null} />,
};
