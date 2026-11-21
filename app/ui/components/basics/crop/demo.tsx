import { useState } from 'preact/hooks';
import { ImageCrop } from './ImageCrop.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';

// A drawn picture, so the demo needs no file.
const PICTURE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="600"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="#7c5cff"/><stop offset="1" stop-color="#c2182a"/></linearGradient></defs><rect width="900" height="600" fill="url(#g)"/><circle cx="450" cy="260" r="140" fill="#fff" opacity=".85"/><rect x="250" y="430" width="400" height="80" rx="40" fill="#fff" opacity=".6"/></svg>')}`;

export function Demo() {
  const [out, setOut] = useState<string | null>(null);
  return <Row gap={5} wrap align="start">
      <ImageCrop src={PICTURE} aspect={2 / 3} onCrop={b => setOut(URL.createObjectURL(b))} saveLabel="Crop" />
      <Stack gap={2}>
        <TypographyMuted>Drag, wheel to zoom, arrows to nudge. The result:</TypographyMuted>
        {out && <img src={out} alt="" width={160} />}
      </Stack>
    </Row>;
}
