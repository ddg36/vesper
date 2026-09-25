import { h } from 'preact';
import { ScrollArea } from './ScrollArea.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const items = Array.from({ length: 30 }, (_, i) => `Elemento ${i + 1}`);
  return <Row gap={6}>
      <ScrollArea className="vesper-scroll-area-demo-v">
        <Stack gap={1}>
          {items.map(it => <div class="vesper-scroll-area-demo-item" key={it}>{it}</div>)}
        </Stack>
      </ScrollArea>
      <ScrollArea className="vesper-scroll-area-demo-h">
        <Row className="vesper-scroll-area-demo-row">
          {items.slice(0, 12).map(it => <div class="vesper-scroll-area-demo-chip" key={it}>{it}</div>)}
        </Row>
      </ScrollArea>
    </Row>
  ;
}
