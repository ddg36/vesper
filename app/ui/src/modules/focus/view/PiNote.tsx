// What the local model wrote for Focus (ideas grouped, the week's report), to
// read and keep: "Save to the Wiki" puts it under Focus/ as a page.
import { useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Spacer } from '/ui/components/basics/layout/Layout.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';
import { navigate } from '../../../navigate';

export type Note = { title: string; page: string; status: 'loading' } | { title: string; page: string; status: 'done'; text: string } | { title: string; page: string; status: 'error'; code: string };

export function PiNote({ note, onClose }: { note: Note; onClose: () => void }) {
  const [saved, setSaved] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const path = `Focus/${note.page}-${new Date().toISOString().slice(0, 10)}.md`;
  const save = (text: string) => api('/wiki/file', { path, text: `# ${note.title}\n\n${text}\n` }, 'PUT').then(() => setSaved(path), (e: any) => setError(e?.code ?? String(e)));
  return (
    <DialogContent open onOpenChange={onClose}>
      <DialogHeader><DialogTitle>{note.title}</DialogTitle></DialogHeader>
      {note.status === 'loading' && <Spinner size={16} label={t('focus.thinking')} />}
      {note.status === 'error' && <Alert tone="err" icon="warning">{errorText(note.code)}</Alert>}
      {note.status === 'done' && (note.text ? <Markdown text={note.text} /> : <TypographyMuted>{t('focus.pi_note_empty')}</TypographyMuted>)}
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <DialogFooter>
        {saved && <TypographyMuted>{t('focus.pi_note_saved', { path: saved })}</TypographyMuted>}
        <Spacer />
        {saved
          ? <Button variant="ghost" icon="book" onClick={() => { navigate({ view: 'wiki', id: saved }); onClose(); }}>{t('focus.pi_note_open')}</Button>
          : note.status === 'done' && note.text && <Button icon="save" onClick={() => save(note.text)}>{t('focus.pi_note_save')}</Button>}
      </DialogFooter>
    </DialogContent>
  );
}
