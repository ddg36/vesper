import { useState } from 'preact/hooks';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandSeparator, CommandItem, CommandShortcut } from './Command.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [selected, setSelected] = useState('');

  return <Stack style="max-width:300px;">
      <Command className="vesper-command-demo" onSelect={setSelected}>
        <CommandInput placeholder="Type a command..."  />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
          <CommandGroup heading="Suggestions">
            <CommandItem value="calendario" icon="chevronRight">
              Calendar
              <CommandShortcut>⌘K</CommandShortcut>
            </CommandItem>
            <CommandItem value="emoji" icon="check">Search emoji</CommandItem>
            <CommandItem value="calculadora" icon="chevronRight">Calculator</CommandItem>
          </CommandGroup>
          <CommandSeparator />
          <CommandGroup heading="Settings">
            <CommandItem value="profile" icon="bookmark">Profile</CommandItem>
            <CommandItem value="preferences" icon="warning" keywords="settings preferences">Preferences</CommandItem>
          </CommandGroup>
        </CommandList>
      </Command>
      {selected && <p style="margin:0;font-size:12px;color:var(--vesper-text-dim);">You picked: <strong style="color:var(--vesper-accent);">{selected}</strong></p>}
    </Stack>
  ;
}
