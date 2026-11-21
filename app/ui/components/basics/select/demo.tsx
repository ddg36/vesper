import { useState } from 'preact/hooks';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './Select.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const FRUITS = [
  { value: 'apple', label: 'Apple' },
  { value: 'banana', label: 'Banana' },
  { value: 'blueberry', label: 'Blueberry' },
  { value: 'grapes', label: 'Grapes' },
  { value: 'pineapple', label: 'Pineapple' },
];

export function Demo() {
  const [fruit, setFruit] = useState('blueberry');

  return (
    <Stack gap={4} style="max-width:220px;">
      <Select value={fruit} onValueChange={setFruit}>
        <SelectTrigger>
          <SelectValue placeholder="Pick a fruit" />
        </SelectTrigger>
        <SelectContent>
          {FRUITS.map(f => (
            <SelectItem key={f.value} value={f.value}>{f.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select disabled>
        <SelectTrigger>
          <SelectValue placeholder="Disabled" />
        </SelectTrigger>
      </Select>
    </Stack>
  );
}
