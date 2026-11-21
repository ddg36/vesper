import { Button } from '/ui/components/basics/button/Button.tsx';
import { toast, Toaster } from './Sonner.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  return <Stack gap={6}>
      <Row wrap>
        <Button variant="outline" onClick={() => toast('Event created')}>Basic toast</Button>
        <Button variant="outline" onClick={() => toast.success('Saved', { description: 'Your changes were saved.' })}>Success</Button>
        <Button variant="outline" onClick={() => toast.error('Something went wrong', { description: 'Could not reach the server.' })}>Error</Button>
      </Row>
      <p style="margin:0;font-size:12px;color:var(--vesper-text-dim);">Toasts show up at the bottom right of the page.</p>
      <Toaster />
    </Stack>;
}
