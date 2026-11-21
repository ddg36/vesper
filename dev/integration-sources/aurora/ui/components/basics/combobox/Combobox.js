const { html } = globalThis;
const { useState } = globalThis.preactHooks;
import { Popover, PopoverTrigger, PopoverContent } from '/ui/components/basics/popover/Popover.js';
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from '/ui/components/basics/command/Command.js';
import { Button } from '/ui/components/basics/button/Button.js';
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// El Combobox real de shadcn no es un componente nuevo -- es Popover +
// Command compuestos. Acá mismo: no se inventa un tercer primitivo, se
// usan los dos que ya existen tal cual.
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

  return html`
    <${Popover} open=${open} onOpenChange=${setOpen} className="au-combobox">
      <${PopoverTrigger} className="au-combobox-trigger">
        <${Button} variant="outline">
          <span>${current ? current.label : 'Elegí un framework...'}<//>
          <${Icon} name="chevronDown" size=${13} />
        <//>
      <//>
      <${PopoverContent} className="au-combobox-content">
        <${Command} onSelect=${v => { setValue(v === value ? '' : v); setOpen(false); }}>
          <${CommandInput} placeholder="Buscar framework..." />
          <${CommandList}>
            <${CommandEmpty}>Sin resultados.<//>
            <${CommandGroup}>
              ${FRAMEWORKS.map(f => html`
                <${CommandItem} key=${f.value} value=${f.value} icon=${f.value === value ? 'check' : undefined}>${f.label}<//>
              `)}
            <//>
          <//>
        <//>
      <//>
    <//>
  `;
}
