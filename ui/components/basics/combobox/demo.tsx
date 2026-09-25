import { useState } from 'preact/hooks';
import { Popover, PopoverTrigger, PopoverContent } from '/ui/components/basics/popover/Popover.tsx';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '/ui/components/basics/command/Command.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';

// The real shadcn Combobox isn't a new component -- it's Popover +
// Command composed. Right here: no third primitive is invented, the
// two that already exist are used as-is.
const FRAMEWORKS = [
  { value: 'next', label: 'Next.js' },
  { value: 'svelte', label: 'SvelteKit' },
  { value: 'nuxt', label: 'Nuxt.js' },
  { value: 'remix', label: 'Remix' },
  { value: 'astro', label: 'Astro' },
];

export function Demo() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const current = FRAMEWORKS.find(f => f.value === value);

  return <Popover open={open} onOpenChange={setOpen} className="vesper-combobox">
      <PopoverTrigger className="vesper-combobox-trigger">
        <Button variant="outline">
          <span>{current ? current.label : 'Pick a framework...'}</span>
          <Icon name="chevronDown" size={13}  />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="vesper-combobox-content">
        <Command onSelect={v => { setValue(v === value ? '' : v); setOpen(false); }}>
          <CommandInput placeholder="Search framework..."  />
          <CommandList>
            <CommandEmpty>No results.</CommandEmpty>
            <CommandGroup>
              {FRAMEWORKS.map(f => (
                <CommandItem key={f.value} value={f.value} icon={f.value === value ? 'check' : undefined}>{f.label}</CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  ;
}
