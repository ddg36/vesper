import { h } from 'preact';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Popover, PopoverTrigger, PopoverContent } from './Popover.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Popover>
      <PopoverTrigger>
        <Button variant="outline">Open popover</Button>
      </PopoverTrigger>
      <PopoverContent>
        <Stack gap={3} style="width:220px;">
          <div>
            <strong style="font-size:13px;color:var(--vesper-text);">Dimensions</strong>
            <p style="margin:2px 0 0;font-size:12px;color:var(--vesper-text-dim);">Set the size of the panel.</p>
          </div>
          <Stack>
            <Row>
              <Label htmlFor="vesper-popover-demo-w" className="vesper-popover-demo-label">Width</Label>
              <Input id="vesper-popover-demo-w" defaultValue="100%" className="vesper-popover-demo-input"  />
            </Row>
            <Row>
              <Label htmlFor="vesper-popover-demo-h" className="vesper-popover-demo-label">Height</Label>
              <Input id="vesper-popover-demo-h" defaultValue="25px" className="vesper-popover-demo-input"  />
            </Row>
          </Stack>
        </Stack>
      </PopoverContent>
    </Popover>;
}
