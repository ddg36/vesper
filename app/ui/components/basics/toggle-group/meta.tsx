import { ToggleGroup, ToggleGroupItem } from './ToggleGroup.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { options: 'Left, Center, Right', value: 'Left', type: 'single' },
  fields: [{ key: 'options', kind: 'text' }, { key: 'value', kind: 'text' }, { key: 'type', kind: 'select', options: ['single', 'multiple'] }],
  render: p => (
    <ToggleGroup type={p.type} value={p.type === 'multiple' ? listOf(p.value) : p.value} onValueChange={() => {}}>
      {listOf(p.options).map(o => <ToggleGroupItem key={o} value={o}>{o}</ToggleGroupItem>)}
    </ToggleGroup>
  ),
};
