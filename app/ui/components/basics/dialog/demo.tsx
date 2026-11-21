import { Button } from '/ui/components/basics/button/Button.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from './Dialog.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return (
    <Row gap={0} justify="center" className="vesper-dialog-demo-scene">
      <div class="vesper-dialog-demo-deco"></div>
      <Dialog>
        <DialogTrigger>
          <Button variant="outline">Edit profile</Button>
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit profile</DialogTitle>
            <DialogDescription>Make changes to your profile here. Save when you are done.</DialogDescription>
          </DialogHeader>
          <Stack gap={3} style="margin:12px 0;">
            <Stack gap={1}>
              <Label htmlFor="vesper-dialog-demo-name">Name</Label>
              <Input id="vesper-dialog-demo-name" defaultValue="Vesper" />
            </Stack>
            <Stack gap={1}>
              <Label htmlFor="vesper-dialog-demo-user">Username</Label>
              <Input id="vesper-dialog-demo-user" defaultValue="@vesper" />
            </Stack>
          </Stack>
          <DialogFooter>
            <Button variant="primary">Save changes</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Row>
  );
}
