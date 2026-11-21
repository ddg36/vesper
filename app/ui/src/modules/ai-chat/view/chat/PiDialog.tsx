// Pi extension dialogs (select / confirm / input / editor). Any device can
// answer; the bridge closes it everywhere.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { t } from '../../../../i18n';
import type { Chat } from '../../scripts/chat/useChat';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { isQuestion } from './QuestionCard';

/** In a character's chat its own requests (an approval for a tool, a question) come from it: its face, its name. */
export function PiDialog({ chat, asker }: { chat: Chat; asker?: { name: string; avatar?: string } }) {
  const dialog = chat.dialogs[0];
  // Key edits by dialog id: empty text is intentional, not prefill.
  const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
  if (!dialog || isQuestion(dialog)) return null;
  const value = editing?.id === dialog.id ? editing.value : dialog.method === 'editor' ? dialog.prefill ?? '' : '';
  const setValue = (text: string) => setEditing({ id: dialog.id, value: text });
  // vesper's auth module flags the next input as a secret (API key).
  const secret = chat.status['vesper-auth-secret'] === 'true';
  const reply = (answer: { value?: string; confirmed?: boolean; cancelled?: boolean; remember?: boolean }) => {
    setEditing(null);
    chat.answer(dialog.id, answer);
  };
  return (
    <DialogContent open onOpenChange={() => reply({ cancelled: true })}>
      <DialogHeader>
        {asker && (
          <Row gap={2} align="center" className="vesper-pi-dialog-asker">
            {asker.avatar && <img src={asker.avatar} alt="" class="vesper-pi-dialog-face" />}
            <strong>{t('chars.asks', { name: asker.name })}</strong>
          </Row>
        )}
        <DialogTitle>{dialog.title}</DialogTitle>
        {dialog.message && <DialogDescription>{dialog.message}</DialogDescription>}
      </DialogHeader>
      {dialog.method === 'select' && (
        <Stack>
          {(dialog.options ?? []).map((option: string) => (
            <Button key={option} onClick={() => reply({ value: option })}>{option}</Button>
          ))}
        </Stack>
      )}
      {dialog.method === 'input' && (
        <form onSubmit={e => { e.preventDefault(); reply({ value }); }}>
          <Input type={secret ? 'password' : 'text'} autoFocus placeholder={dialog.placeholder ?? ''} value={value}
            onInput={(e: any) => setValue(e.currentTarget.value)} />
        </form>
      )}
      {dialog.method === 'editor' && (
        <Textarea rows={10} value={value} onInput={(e: any) => setValue(e.currentTarget.value)} />
      )}
      <DialogFooter>
        {dialog.method === 'confirm' && (
          <Button variant="ghost" onClick={() => reply({ confirmed: false, remember: true })}>{t('approval.never')}</Button>
        )}
        <Button onClick={() => reply({ cancelled: true })}>{t('common.cancel')}</Button>
        {dialog.method === 'confirm' && <Button onClick={() => reply({ confirmed: true, remember: true })}>{t('approval.always')}</Button>}
        {dialog.method === 'confirm' && <Button variant="primary" onClick={() => reply({ confirmed: true })}>{t('common.confirm')}</Button>}
        {(dialog.method === 'input' || dialog.method === 'editor') && (
          <Button variant="primary" onClick={() => reply({ value })}>{t('common.accept')}</Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}
