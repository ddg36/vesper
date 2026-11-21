import { Button } from '/ui/components/basics/button/Button.tsx';
import { Drawer, DrawerTrigger, DrawerContent, DrawerHeader, DrawerTitle, DrawerDescription, DrawerFooter } from './Drawer.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Row gap={0} justify="center" className="vesper-drawer-demo-scene">
      <Drawer>
        <DrawerTrigger>
          <Button variant="outline">Open drawer</Button>
        </DrawerTrigger>
        <DrawerContent>
          <DrawerHeader>
            <DrawerTitle>Move goal</DrawerTitle>
            <DrawerDescription>Drag the handle down to close.</DrawerDescription>
          </DrawerHeader>
          <p style="margin:16px 0;font-size:12.5px;color:var(--vesper-text-dim);">Drawer content here.</p>
          <DrawerFooter>
            <Button variant="primary">Confirm</Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    </Row>;
}
