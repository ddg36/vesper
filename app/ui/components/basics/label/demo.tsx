import { Label } from './Label.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack style="max-width:260px;">
      <Label htmlFor="vesper-label-demo-input">Username</Label>
      <input id="vesper-label-demo-input" type="text" placeholder="vesper" class="vesper-label-demo-input" />
    </Stack>;
}
