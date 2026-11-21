import { RadioGroup, RadioGroupItem } from './RadioGroup.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { options: 'Free, Pro, Team', value: 'Pro' },
  fields: [{ key: 'options', kind: 'text' }, { key: 'value', kind: 'text' }],
  render: p => (
    <RadioGroup value={p.value} onValueChange={() => {}}>
      {listOf(p.options).map(o => <label key={o}><RadioGroupItem value={o} /> {o}</label>)}
    </RadioGroup>
  ),
};
