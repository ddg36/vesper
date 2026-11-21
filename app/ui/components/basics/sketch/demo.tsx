import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Sketch } from './Sketch.tsx';

export function Demo() {
  const [strokes, setStrokes] = useState<number[][]>([[40, 150, 120, 60, 200, 150, 280, 60]]);
  return (
    <Stack gap={1}>
      <Sketch strokes={strokes} onStroke={s => setStrokes([...strokes, s])} label="Draw here" />
      <Button size="sm" variant="ghost" icon="trash" onClick={() => setStrokes([])}>Clear</Button>
    </Stack>
  );
}
