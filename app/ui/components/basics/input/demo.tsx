import { Input } from './Input.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={3} style="max-width:280px;">
      <Input placeholder="Email" type="email"  />
      <Input placeholder="Password" type="password"  />
      <Input placeholder="Disabled" disabled  />
      <Input placeholder="Invalid" invalid  />
      <Input size="sm" placeholder="Small (size sm)" />
      <Input variant="ghost" placeholder="Ghost: a box only when focused" />
      <Input variant="title" placeholder="Title variant" />
    </Stack>;
}
