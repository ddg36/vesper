import { useState } from 'preact/hooks';
import { Calendar } from './Calendar.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [date, setDate] = useState(new Date());
  return <Stack gap={3}>
      <Calendar value={date} onChange={setDate}  />
      <p style="color:var(--vesper-text-dim);font-size:12.5px;margin:0;">
        Selected: <strong style="color:var(--vesper-accent)">{date.toLocaleDateString('en-US', { day: '2-digit', month: 'long', year: 'numeric' })}</strong>
      </p>
    </Stack>;
}
