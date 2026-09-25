import { useState } from 'preact/hooks';
import { Switch } from './Switch.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [notif, setNotif] = useState(true);
  return <Stack gap={4}>
      <label class="vesper-switch-row">
        <Switch checked={notif} onCheckedChange={setNotif} id="vesper-switch-demo-1"  />
        <span>Notifications</span>
      </label>
      <label class="vesper-switch-row">
        <Switch disabled  />
        <span style="color:var(--vesper-text-muted);">Disabled</span>
      </label>
      <label class="vesper-switch-row">
        <Switch disabled checked={true}  />
        <span style="color:var(--vesper-text-muted);">Disabled, on</span>
      </label>
    </Stack>;
}
