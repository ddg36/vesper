// Pi Sessions, opened from the chat list: each folder Pi ran in, with its
// sessions. Shows where they point, not what they say; a click opens the
// chat a session already is, else reads it without making it a chat; the trash
// deletes it (no question asked, as the person wants).
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '/ui/components/basics/accordion/Accordion.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Empty, EmptyHeader, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import { useState } from 'preact/hooks';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { useSessionSearch, usePiSessions, type PiSession } from '../../scripts/chat/piSessions';

const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

function SessionRow({ session, onOpen, onDelete }: { session: PiSession; onOpen: () => void; onDelete: () => void }) {
  return (
    <Item onClick={onOpen} title={session.file}>
      <ItemContent>
        <ItemTitle>
          {session.chat?.title || new Date(session.started_at).toLocaleString()}
          {session.chat && <Badge variant={session.chat.archived ? 'outline' : 'secondary'}>{t(session.chat.archived ? 'pi_sessions.archived_chat' : 'pi_sessions.chat')}</Badge>}
        </ItemTitle>
        <ItemDescription>{t('pi_sessions.session_meta', { time: new Date(session.modified).toLocaleString(), size: size(session.bytes) })}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button iconOnly icon="trash" title={t('chat.delete')} onClick={(e: Event) => { e.stopPropagation(); onDelete(); }} />
      </ItemActions>
    </Item>
  );
}

export function PiSessionsDialog({ search = '', onOpen, onPreview, onClose }: { search?: string; onOpen: (chatId: string) => void; onPreview: (file: string) => void; onClose: () => void }) {
  const { folders, error, reload, remove } = usePiSessions();
  const [query, setQuery] = useState(search);
  const hits = useSessionSearch(query);
  const chatOf = new Map(folders?.flatMap(f => f.sessions.filter(s => s.chat).map(s => [s.file, s.chat!.id] as const)) ?? []);
  const openFile = (file: string) => (chatOf.has(file) ? onOpen(chatOf.get(file)!) : onPreview(file));
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-chat-panel">
      <DialogHeader>
        <Row gap={2}>
          <DialogTitle>{t('pi_sessions.title')}</DialogTitle>
          <Spacer />
          <Button iconOnly icon="refresh" title={t('pi_sessions.refresh')} onClick={reload} />
        </Row>
      </DialogHeader>
      <Stack gap={2} className="vesper-chat-panel-body">
        <TypographyMuted>{t('pi_sessions.intro')}</TypographyMuted>
        <Input type="search" value={query} placeholder={t('pi_sessions.search')} aria-label={t('pi_sessions.search')} onInput={(e: any) => setQuery(e.currentTarget.value)} />
        {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
        {hits && (hits.length ? (
          <Stack gap={1}>
            {hits.map(hit => (
              <Item key={`${hit.file}${hit.entry_id}`} onClick={() => openFile(hit.file)} title={hit.file}>
                <ItemContent>
                  <ItemTitle>{hit.snippet}</ItemTitle>
                  <ItemDescription>{t(hit.role === 'user' ? 'chat.you' : 'pi_sessions.model')} · {hit.cwd} · {hit.timestamp ? new Date(hit.timestamp).toLocaleString() : ''}</ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </Stack>
        ) : <Empty><EmptyHeader><EmptyTitle>{t('pi_sessions.no_hits')}</EmptyTitle></EmptyHeader></Empty>)}
        {!hits && folders?.length === 0 && <Empty><EmptyHeader><EmptyTitle>{t('pi_sessions.none')}</EmptyTitle></EmptyHeader></Empty>}
        {!hits && folders && folders.length > 0 && (
          <Accordion multiple>
            {folders.map(folder => (
              <AccordionItem key={folder.cwd} value={folder.cwd}>
                <AccordionTrigger>
                  <Row gap={2} wrap>
                    <span class="vesper-pi-sessions-path">{folder.cwd || t('pi_sessions.no_folder')}</span>
                    <Badge variant="secondary">{folder.sessions.length}</Badge>
                    {!folder.exists && <Badge variant="destructive">{t('pi_sessions.missing')}</Badge>}
                  </Row>
                </AccordionTrigger>
                <AccordionContent>
                  <Stack gap={1}>
                    {folder.sessions.map(s => (
                      <SessionRow key={s.file} session={s} onOpen={() => openFile(s.file)} onDelete={() => remove(s.file)} />
                    ))}
                  </Stack>
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        )}
      </Stack>
    </DialogContent>
  );
}
