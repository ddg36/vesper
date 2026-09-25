import { useState, useEffect } from 'preact/hooks';
import { Progress } from './Progress.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [value, setValue] = useState(35);

  useEffect(() => {
    const id = setInterval(() => setValue(v => (v >= 100 ? 10 : v + 12)), 900);
    return () => clearInterval(id);
  }, []);

  return <Stack gap={4} style="max-width:300px;">
      <Progress value={value}  />
      <Progress value={66}  />
      <Progress value={100}  />
    </Stack>;
}
