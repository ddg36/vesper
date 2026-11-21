import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CompareCurtain } from './CompareCurtain.tsx';
import { Lightbox, LightboxImage } from './Lightbox.tsx';

// An arrow pointing up-right, so turns and mirrors are easy to see.
const ARROW = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#1f2937"/><path d="M60 160L240 50M240 50h-70M240 50v70" stroke="#f472b6" stroke-width="18" fill="none" stroke-linecap="round"/></svg>')}`;
const EDITED = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#14532d"/><path d="M60 160L240 50M240 50h-70M240 50v70" stroke="#67e8f9" stroke-width="18" fill="none" stroke-linecap="round"/></svg>')}`;

export function Demo() {
  const [src, setSrc] = useState(ARROW);
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(50);
  return (
    <Stack gap={3}>
      <Row gap={3}>
        <LightboxImage src={src} alt="Arrow" title="LightboxImage: click to open" />
        <Button variant="outline" icon="image" onClick={() => setOpen(true)}>Open</Button>
      </Row>
      <div class="vesper-lightbox-demo-comparison">
        <img src={EDITED} alt="Edited arrow" />
        <CompareCurtain mode="split" position={position} onPositionChange={setPosition} original={
          <div class="vesper-lightbox-demo-original"><img src={ARROW} alt="Original arrow" /></div>
        } />
      </div>
      {open && <Lightbox src={src} alt="Arrow" onClose={() => setOpen(false)} onSave={url => { setSrc(url); setOpen(false); }} />}
    </Stack>
  );
}
