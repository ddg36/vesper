// Pi extension dialogs (select / confirm / input / editor). Any device can
// answer; the bridge closes it everywhere.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { t } from '../../../../i18n';
import type { Chat } from '../../scripts/chat/useChat';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export function PiDialog({ chat }: { chat: Chat }) {
  const dialog = chat.dialogs[0];
  const [value, setValue] = useState('');
  if (!dialog) return null;
  // vesper's auth module flags the next input as a secret (API key).
  const secret = chat.status['vesper-auth-secret'] === 'true';
  const reply = (answer: { value?: string; confirmed?: boolean; cancelled?: boolean; remember?: boolean }) => {
    setValue('');
    chat.answer(dialog.id, answer);
  };
  return (
    <DialogContent open onOpenChange={() => reply({ cancelled: true })}>
      <DialogHeader>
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
        <Textarea rows={10} value={value || dialog.prefill || ''} onInput={(e: any) => setValue(e.currentTarget.value)} />
      )}
      <DialogFooter>
        {dialog.method === 'confirm' && (
          <Button variant="ghost" onClick={() => reply({ confirmed: false, remember: true })}>{t('approval.never')}</Button>
        )}
        <Button onClick={() => reply({ cancelled: true })}>{t('common.cancel')}</Button>
        {dialog.method === 'confirm' && <Button onClick={() => reply({ confirmed: true, remember: true })}>{t('approval.always')}</Button>}
        {dialog.method === 'confirm' && <Button variant="primary" onClick={() => reply({ confirmed: true })}>{t('common.confirm')}</Button>}
        {(dialog.method === 'input' || dialog.method === 'editor') && (
          <Button variant="primary" onClick={() => reply({ value: value || dialog.prefill || '' })}>{t('common.accept')}</Button>
        )}
      </DialogFooter>
    </DialogContent>
  );
}
