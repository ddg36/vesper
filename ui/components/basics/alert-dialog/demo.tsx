import { useState } from 'preact/hooks';
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from './AlertDialog.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function Demo() {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState('');

  // Decorative background -- only so the glass effect of the overlay has
  // something with color behind it to blur. In the real app that "something"
  // already exists (panels, text, icons); here the preview scene starts
  // empty and black, so without this the blur isn't visible.
  return <Stack gap={3} align="start" className="vesper-alert-dialog-demo-scene">
      <div class="vesper-alert-dialog-demo-deco"></div>
      <button type="button" class="vesper-alert-dialog-btn vesper-alert-dialog-action is-danger" onClick={() => setOpen(true)}>
        Delete account
      </button>
      {result && <p style="color:var(--vesper-text-dim);font-size:12.5px;">Last result: {result}</p>}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Are you sure?</AlertDialogTitle>
            <AlertDialogDescription>This cannot be undone. Your account and all its data will be removed from our servers for good.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => { setOpen(false); setResult('cancelled'); }}>Cancel</AlertDialogCancel>
            <AlertDialogAction danger onClick={() => { setOpen(false); setResult('confirmed'); }}>Yes, delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Stack>
  ;
}
