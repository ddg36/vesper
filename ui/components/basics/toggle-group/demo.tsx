import { useState } from 'preact/hooks';
import { ToggleGroup, ToggleGroupItem } from './ToggleGroup.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [align, setAlign] = useState('left');
  const [marks, setMarks] = useState(['bold']);

  return <Stack gap={4}>
      <ToggleGroup type="single" value={align} onValueChange={setAlign}>
        <ToggleGroupItem value="left" icon="chevronLeft"  />
        <ToggleGroupItem value="center" icon="check"  />
        <ToggleGroupItem value="right" icon="chevronRight"  />
      </ToggleGroup>

      <ToggleGroup type="multiple" value={marks} onValueChange={setMarks}>
        <ToggleGroupItem value="bold">Bold</ToggleGroupItem>
        <ToggleGroupItem value="italic">Italic</ToggleGroupItem>
        <ToggleGroupItem value="underline">Underline</ToggleGroupItem>
      </ToggleGroup>
    </Stack>;
}
