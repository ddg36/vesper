const { html } = globalThis;
const { useState } = globalThis.preactHooks;
import { Popover, PopoverTrigger, PopoverContent } from '/ui/components/basics/popover/Popover.js';
import { Calendar } from '/ui/components/basics/calendar/Calendar.js';
import { Button } from '/ui/components/basics/button/Button.js';

// Igual que Combobox: no es un primitivo nuevo, es Popover + Calendar
// compuestos (tal como lo hace shadcn de verdad).
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function formatDate(d) {
  return `${String(d.getDate()).padStart(2, '0')} ${MESES[d.getMonth()]} ${d.getFullYear()}`;
}

export function Demo() {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(null);

  return html`
    <${Popover} open=${open} onOpenChange=${setOpen}>
      <${PopoverTrigger} className="au-date-picker-trigger">
        <${Button} variant="outline">
          <span>${date ? formatDate(date) : 'Elegí una fecha'}<//>
        <//>
      <//>
      <${PopoverContent}>
        <${Calendar} value=${date} onChange=${d => { setDate(d); setOpen(false); }} />
      <//>
    <//>
  `;
}
