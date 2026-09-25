// "Send to scratchpad": pick a note (or name a new one) for an assistant
// message; it lands as blocks marked with this chat.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemGroup, ItemContent, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { errorText, t } from '../../../../i18n';
import { navigate } from '../../../../navigate';
import { listNotes, sendToNote, type Note } from '../../../scratchpad/scripts/notes';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export function SendToNoteDialog({ markdown, entryId, chatId, onClose }: { markdown: string; entryId?: string; chatId: string; onClose: () => void }) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [title, setTitle] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { listNotes().then(setNotes, err => setError(err.code ?? String(err))); }, []);

  const send = (target: { noteId: string } | { title: string }) =>
    sendToNote(target, markdown, chatId, entryId).then(setSent, err => setError(err.code ?? String(err)));

  return (
    <DialogContent open onOpenChange={onClose}>
      <DialogHeader><DialogTitle>{t(sent ? 'chat.sent_to_note' : 'chat.send_to_note')}</DialogTitle></DialogHeader>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      {!sent && (
        <>
          <ItemGroup label={t('chat.send_to_note')} className="vesper-chat-note-picker">
            {notes?.map(note => (
              <Item key={note.id} onClick={() => send({ noteId: note.id })} title={note.title}>
                <ItemMedia icon="note" />
                <ItemContent><ItemTitle>{note.title || t('scratchpad.untitled')}</ItemTitle></ItemContent>
              </Item>
            ))}
          </ItemGroup>
          <Row as="form" className="vesper-chat-note-new" onSubmit={e => { e.preventDefault(); send({ title }); }}>
            <Input maxLength={200} value={title} placeholder={t('chat.new_note_title')} onInput={(e: any) => setTitle(e.currentTarget.value)} />
            <Button type="submit" icon="plus">{t('scratchpad.new')}</Button>
          </Row>
        </>
      )}
      <DialogFooter>
        <Button onClick={onClose}>{t(sent ? 'common.accept' : 'common.cancel')}</Button>
        {sent && <Button variant="primary" icon="note" onClick={() => { navigate({ view: 'scratchpad', id: sent }); onClose(); }}>{t('chat.open_note')}</Button>}
      </DialogFooter>
    </DialogContent>
  );
}
