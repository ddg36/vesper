// The trash: deleted chats and Pi sessions wait 30 days. Restore puts the
// session back in Pi and opens it as a chat; the cross removes it for good.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Empty, EmptyHeader, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';

interface Trashed { id: string; file: string; name: string; cwd: string; deleted_at: number }

export function TrashDialog({ onOpen, onClose }: { onOpen: (chatId: string) => void; onClose: () => void }) {
  const [items, setItems] = useState<Trashed[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failed = (e: any) => setError(e.code ?? String(e));
  const reload = () => api<Trashed[]>('/ai-chat/trash').then(setItems, failed);
  useEffect(() => { reload(); }, []);
  const restore = (item: Trashed) => api<{ file: string }>(`/ai-chat/trash/${item.id}/restore`, {})
    .then(({ file }) => api<{ id: string }>('/ai-chat/pi-sessions/open', { file }))
    .then(chat => onOpen(chat.id), failed);
  const forget = (item: Trashed) => api(`/ai-chat/trash/${item.id}`, undefined, 'DELETE').then(reload, failed);
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-chat-panel">
      <DialogHeader><DialogTitle>{t('trash.title')}</DialogTitle></DialogHeader>
      <Stack gap={2} className="vesper-chat-panel-body">
        <TypographyMuted>{t('trash.intro')}</TypographyMuted>
        {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
        {items?.length === 0 && <Empty><EmptyHeader><EmptyTitle>{t('trash.empty')}</EmptyTitle></EmptyHeader></Empty>}
        {items?.map(item => (
          <Item key={item.id} title={item.file}>
            <ItemContent>
              <ItemTitle>{item.name || t('chat.untitled', { time: new Date(item.deleted_at).toLocaleString() })}</ItemTitle>
              <ItemDescription>{t('trash.meta', { cwd: item.cwd || '—', time: new Date(item.deleted_at).toLocaleString() })}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button iconOnly icon="refresh" title={t('trash.restore')} onClick={() => restore(item)} />
              <Button iconOnly icon="close" title={t('trash.forget')} onClick={() => forget(item)} />
            </ItemActions>
          </Item>
        ))}
      </Stack>
    </DialogContent>
  );
}
