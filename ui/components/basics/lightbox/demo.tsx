import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Lightbox } from './Lightbox.tsx';

// An arrow pointing up-right, so turns and mirrors are easy to see.
const ARROW = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="#1f2937"/><path d="M60 160L240 50M240 50h-70M240 50v70" stroke="#f472b6" stroke-width="18" fill="none" stroke-linecap="round"/></svg>')}`;

export function Demo() {
  const [src, setSrc] = useState(ARROW);
  const [open, setOpen] = useState(false);
  return (
    <Row gap={3}>
      <img src={src} alt="Arrow" width={160} style="cursor:zoom-in;border-radius:8px" onClick={() => setOpen(true)} />
      <Button variant="outline" icon="image" onClick={() => setOpen(true)}>Open</Button>
      {open && <Lightbox src={src} alt="Arrow" onClose={() => setOpen(false)} onSave={url => { setSrc(url); setOpen(false); }} />}
    </Row>
  );
}
