import { ICON_NAMES, Icon } from './Icon.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { name: 'star', size: 18 },
  fields: [{ key: 'name', kind: 'select', options: ICON_NAMES }, { key: 'size', kind: 'number' }],
  render: p => <Icon name={p.name} size={Number(p.size)} />,
};
