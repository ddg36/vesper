import { useState } from 'preact/hooks';
import { Popover, PopoverTrigger, PopoverContent } from '/ui/components/basics/popover/Popover.tsx';
import { Calendar } from '/ui/components/basics/calendar/Calendar.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';

// Igual que Combobox: no es un primitivo nuevo, es Popover + Calendar
// compuestos (tal como lo hace shadcn de verdad).
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDate(d) {
  return `${String(d.getDate()).padStart(2, '0')} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function Demo() {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(null);

  return <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className="vesper-date-picker-trigger">
        <Button variant="outline">
          <span>{date ? formatDate(date) : 'Pick a date'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent>
        <Calendar value={date} onChange={d => { setDate(d); setOpen(false); }} />
      </PopoverContent>
    </Popover>;
}
