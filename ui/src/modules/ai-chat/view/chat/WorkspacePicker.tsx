// The chat's folder, in the composer bar. Chosen while the chat is empty
// (recent folders, the default, or browsing); once it has messages it is
// fixed and the menu offers a new chat in another folder instead.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Item, ItemContent, ItemGroup, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

type Listing = { path: string; parent: string | null; folders: { name: string; path: string }[] };

function FolderBrowser({ start, onPick, onClose }: { start?: string; onPick: (path: string) => void; onClose: () => void }) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = (path?: string) =>
    api<Listing>(`/ai-chat/folders${path ? `?path=${encodeURIComponent(path)}` : ''}`).then(l => { setListing(l); setError(null); }, e => setError(e.code ?? String(e)));
  useEffect(() => { open(start); }, []);
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-folder-browser"><Stack>
      <DialogHeader><DialogTitle>{t('chat.workspace.choose')}</DialogTitle></DialogHeader>
      {listing && <TypographyInlineCode>{listing.path}</TypographyInlineCode>}
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <ItemGroup label={t('chat.workspace.choose')} className="vesper-folder-list">
        {listing?.parent && (
          <Item onClick={() => open(listing.parent!)}><ItemMedia icon="folder" /><ItemContent><ItemTitle>..</ItemTitle></ItemContent></Item>
        )}
        {listing?.folders.map(f => (
          <Item key={f.path} onClick={() => open(f.path)}><ItemMedia icon="folder" /><ItemContent><ItemTitle>{f.name}</ItemTitle></ItemContent></Item>
        ))}
        {listing && !listing.folders.length && <TypographyMuted>{t('chat.workspace.no_folders')}</TypographyMuted>}
      </ItemGroup>
      <DialogFooter>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" disabled={!listing} onClick={() => listing && onPick(listing.path)}>{t('chat.workspace.use')}</Button>
      </DialogFooter>
    </Stack></DialogContent>
  );
}

export function WorkspacePicker({ workspace, locked, onPick, onNewChatIn }: {
  workspace: string | null; locked: boolean; onPick: (path: string) => Promise<unknown>; onNewChatIn: (path: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [known, setKnown] = useState<{ default: string; recent: string[] } | null>(null);
  useEffect(() => { if (open) api<{ default: string; recent: string[] }>('/ai-chat/workspaces').then(setKnown, () => {}); }, [open]);

  const current = workspace ?? known?.default ?? '';
  const choose = (path: string) => {
    setError(null);
    (locked ? onNewChatIn(path) : onPick(path)).then(() => { setOpen(false); setBrowsing(false); }, e => setError(e.code ?? String(e)));
  };
  const folders = [...new Set([known?.default, ...(known?.recent ?? [])].filter(Boolean) as string[])];

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger>
          <Button size="sm" variant="ghost" icon="folder" title={current || t('chat.workspace.title')}>{workspace ? folderName(workspace) : t('chat.workspace.default')}</Button>
        </PopoverTrigger>
        <PopoverContent className="vesper-composer-menu"><Stack gap={1}>
          <TypographyMuted>{t(locked ? 'chat.workspace.locked' : 'chat.workspace.title')}</TypographyMuted>
          {current && <TypographyInlineCode>{current}</TypographyInlineCode>}
          <Separator />
          {folders.map(path => (
            <Item key={path} active={!locked && path === current} onClick={() => choose(path)}>
              <ItemMedia icon="folder" />
              <ItemContent>
                <ItemTitle>{folderName(path)}</ItemTitle>
                <ItemDescription>{path === known?.default ? t('chat.workspace.default') : path}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
          <Item onClick={() => setBrowsing(true)}>
            <ItemMedia icon="search" />
            <ItemContent><ItemTitle>{t('chat.workspace.browse')}</ItemTitle></ItemContent>
          </Item>
          {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
        </Stack></PopoverContent>
      </Popover>
      {browsing && <FolderBrowser start={current || undefined} onPick={choose} onClose={() => setBrowsing(false)} />}
    </>
  );
}
