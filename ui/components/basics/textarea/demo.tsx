import { Textarea } from './Textarea.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={3} style="max-width:320px;">
      <Textarea placeholder="Type your message..." rows="4"  />
      <Textarea placeholder="Disabled" rows="2" disabled  />
    </Stack>;
}
