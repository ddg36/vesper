import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card } from '/ui/components/basics/card/Card.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Grid, Row, Spacer, Stack } from './Layout.tsx';

const Label = ({ children }) => <TypographyMuted>{children}</TypographyMuted>;

export function Demo() {
  const [gap, setGap] = useState(2);
  return (
    <Stack gap={4}>
      <Row gap={3}>
        <Label>gap</Label>
        <Slider value={[gap]} min={0} max={6} step={1} onValueChange={([g]: number[]) => setGap(g)} label="Gap" format={(g: number) => `space-${g}`} className="vesper-layout-demo-slider" />
      </Row>

      <Label>Stack: a column</Label>
      <Stack gap={gap as 2}>
        <Badge>first</Badge><Badge>second</Badge><Badge>third</Badge>
      </Stack>

      <Label>Row: side by side, centered; Spacer pushes the rest to the end</Label>
      <Row gap={gap as 2}>
        <Button size="sm" icon="plus" />
        <Badge variant="outline">folder</Badge>
        <Badge variant="outline">model</Badge>
        <Spacer />
        <Button size="sm" variant="primary" icon="send">Send</Button>
      </Row>

      <Label>Row wrap</Label>
      <Row gap={gap as 2} wrap>
        {['aurora', 'music', 'vesper', 'notes', 'photos', 'models', 'steam', 'desktop'].map(t => <Badge key={t} variant="secondary">{t}</Badge>)}
      </Row>

      <Label>Grid: as many columns as fit, each at least 160px</Label>
      <Grid gap={gap as 2} min="160px">
        {[1, 2, 3, 4, 5].map(n => <Card key={n}><Stack gap={1}><strong>Card {n}</strong><TypographyMuted>fits the width</TypographyMuted></Stack></Card>)}
      </Grid>
    </Stack>
  );
}
