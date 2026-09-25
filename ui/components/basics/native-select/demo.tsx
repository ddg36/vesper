import { NativeSelect } from './NativeSelect.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={3} style="max-width:220px;">
      <NativeSelect>
        <option value="">Pick a theme</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
        <option value="auto">Automatic</option>
      </NativeSelect>
      <NativeSelect disabled>
        <option>Disabled</option>
      </NativeSelect>
    </Stack>;
}
