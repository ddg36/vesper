import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Switch } from './Switch.tsx';
import type { BasicMeta } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { label: 'Night mode', checked: false },
  fields: [{ key: 'label', kind: 'text' }, { key: 'checked', kind: 'bool' }],
  render: p => <Row gap={2}><Switch checked={p.checked} />{p.label}</Row>,
};
