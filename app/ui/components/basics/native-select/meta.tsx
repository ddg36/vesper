import { NativeSelect } from './NativeSelect.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { options: 'One, Two, Three', value: 'One' },
  fields: [{ key: 'options', kind: 'text' }, { key: 'value', kind: 'text' }],
  render: p => <NativeSelect value={p.value} onChange={() => {}}>{listOf(p.options).map(o => <option key={o} value={o}>{o}</option>)}</NativeSelect>,
};
