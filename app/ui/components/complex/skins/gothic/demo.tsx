import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import '../skins.ts';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

function Specimen({ skin }: { skin: string }) {
  const [night, setNight] = useState([70]);
  return (
    <div data-skin={skin} style="flex:1;min-width:260px;">
      <Card>
        <CardHeader>
          <CardTitle>The evening watch</CardTitle>
          <CardDescription>{skin === 'default' ? 'Default skin' : 'Gothic skin'} <Badge variant="outline">v1</Badge></CardDescription>
        </CardHeader>
        <CardContent>
          <Stack gap={3}>
            <Input placeholder="Name of the keep" />
            <Row as="label"><Checkbox defaultChecked /> Light the candles</Row>
            <Slider value={night} onValueChange={setNight} label="Darkness" format={v => `${v}%`} />
          </Stack>
        </CardContent>
        <CardFooter>
          <Button variant="primary">Enter</Button>
          <Button variant="outline">Turn back</Button>
        </CardFooter>
      </Card>
    </div>
  );
}

export function Demo() {
  return (
    <Row gap={6} wrap>
      <Specimen skin="default" />
      <Specimen skin="gothic" />
    </Row>
  );
}
