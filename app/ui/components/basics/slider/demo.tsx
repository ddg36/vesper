import { useState } from 'preact/hooks';
import { Slider } from './Slider.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [single, setSingle] = useState([50]);
  const [range, setRange] = useState([25, 75]);
  const [fine, setFine] = useState([0.5]);

  return (
    <Stack gap={6} style="max-width:280px;padding-top:12px;">
      <Stack>
        <p class="vesper-slider-demo-label">Volume: {single[0]} (wheel over it; Shift = ×10)</p>
        <Slider value={single} onValueChange={setSingle} label="Volume" format={v => `${v}%`} />
      </Stack>
      <Stack>
        <p class="vesper-slider-demo-label">Price range: {range[0]} – {range[1]}</p>
        <Slider value={range} onValueChange={setRange} min={0} max={200} step={5} label="Price" format={v => `$${v}`} />
      </Stack>
      <Stack>
        <p class="vesper-slider-demo-label">Temperature: {fine[0]} (step 0.1)</p>
        <Slider value={fine} onValueChange={setFine} min={0} max={2} step={0.1} label="Temperature" />
      </Stack>
      <Stack>
        <p class="vesper-slider-demo-label">Disabled</p>
        <Slider value={[40]} disabled />
      </Stack>
    </Stack>
  );
}
