import { Spinner } from './Spinner.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { size: 16, label: '' },
  fields: [{ key: 'size', kind: 'number' }, { key: 'label', kind: 'text' }],
  render: p => <Spinner size={Number(p.size)} label={p.label} />,
};
