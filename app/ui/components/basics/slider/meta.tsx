import { Slider } from './Slider.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { value: 50, label: '' },
  fields: [{ key: 'value', kind: 'number' }, { key: 'label', kind: 'text' }],
  render: p => <Slider value={[Number(p.value)]} label={p.label || undefined} />,
};
