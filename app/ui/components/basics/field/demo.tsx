import { Field, FieldLabel, FieldContent, FieldDescription } from './Field.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={4} style="max-width:360px;">
      <Field>
        <input type="checkbox" id="vesper-field-demo-cb" style="margin-top:3px;" />
        <FieldContent>
          <FieldLabel htmlFor="vesper-field-demo-cb">Subscribe to the newsletter</FieldLabel>
          <FieldDescription>One email a week, no spam.</FieldDescription>
        </FieldContent>
      </Field>
    </Stack>;
}
