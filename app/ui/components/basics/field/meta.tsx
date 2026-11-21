import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Field, FieldContent, FieldDescription, FieldLabel } from './Field.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { label: 'Subscribe to the newsletter', description: 'One email a week, no spam.', orientation: 'horizontal' },
  fields: [{ key: 'label', kind: 'text' }, { key: 'description', kind: 'text' }, { key: 'orientation', kind: 'select', options: ['horizontal', 'vertical'] }],
  render: p => (
    <Field orientation={p.orientation}>
      {p.orientation === 'horizontal' && <Checkbox checked={false} />}
      <FieldContent>
        <FieldLabel>{p.label}</FieldLabel>
        {p.orientation === 'vertical' && <Input readOnly />}
        <FieldDescription>{p.description}</FieldDescription>
      </FieldContent>
    </Field>
  ),
};
