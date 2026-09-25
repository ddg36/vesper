// Title, mission and next action of a live session: what it is for, so it
// can be found (and reopened) later. Saved for every device of the user.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { t } from '../../../i18n';
import type { TermDetails, TermInfo, Terminals } from '../scripts/terminals';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function DetailsDialog({ session, terminals, onClose }: { session: TermInfo; terminals: Terminals; onClose: () => void }) {
  const [details, setDetails] = useState<TermDetails>({ title: session.title, mission: session.mission, next_action: session.next_action });
  const field = (key: keyof TermDetails) => (e: any) => setDetails(d => ({ ...d, [key]: e.currentTarget.value }));
  const save = async (e: Event) => {
    e.preventDefault();
    await terminals.update(session.id, details);
    onClose();
  };
  return (
    <DialogContent open onOpenChange={onClose}>
      <Stack as="form" onSubmit={save}>
        <DialogHeader><DialogTitle>{t('terminal.details')}</DialogTitle></DialogHeader>
        <Label>{t('terminal.title')}</Label>
        <Input autoFocus maxLength={120} value={details.title} onInput={field('title')} />
        <Label>{t('terminal.mission')}</Label>
        <Textarea rows={3} maxLength={1000} value={details.mission} onInput={field('mission')} />
        <Label>{t('terminal.next_action')}</Label>
        <Input maxLength={1000} value={details.next_action} onInput={field('next_action')} />
        <DialogFooter>
          <Button onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" variant="primary" disabled={!details.title.trim()}>{t('common.save')}</Button>
        </DialogFooter>
      </Stack>
    </DialogContent>
  );
}
