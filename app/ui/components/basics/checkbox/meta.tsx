import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Checkbox } from './Checkbox.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { label: 'Remember me', checked: true },
  fields: [{ key: 'label', kind: 'text' }, { key: 'checked', kind: 'bool' }],
  render: p => <Row gap={2}><Checkbox checked={p.checked} />{p.label}</Row>,
};
