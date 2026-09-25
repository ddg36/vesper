import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { InputGroup, InputGroupAddon, InputGroupInput, InputGroupButton } from './InputGroup.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={3} style="max-width:280px;">
      <InputGroup>
        <InputGroupAddon icon="search"  />
        <InputGroupInput placeholder="Search..."  />
      </InputGroup>
      <InputGroup>
        <InputGroupAddon>https://</InputGroupAddon>
        <InputGroupInput placeholder="your-site.com"  />
      </InputGroup>
      <InputGroup>
        <InputGroupInput type="password" placeholder="Password"  />
        <InputGroupButton><Icon name="check" size={13}  /></InputGroupButton>
      </InputGroup>
    </Stack>;
}
