import { Button } from '/ui/components/basics/button/Button.tsx';
import { Sheet, SheetTrigger, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from './Sheet.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Row gap={0} justify="center" className="vesper-sheet-demo-scene">
      <Sheet>
        <SheetTrigger>
          <Button variant="outline">Open panel</Button>
        </SheetTrigger>
        <SheetContent>
          <SheetHeader>
            <SheetTitle>Settings</SheetTitle>
            <SheetDescription>Adjust the panel preferences.</SheetDescription>
          </SheetHeader>
          <p style="margin:16px 0;font-size:12.5px;color:var(--vesper-text-dim);">Side panel content here.</p>
          <SheetFooter>
            <Button variant="primary">Save</Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </Row>;
}
