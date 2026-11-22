// Read-only Files picker for ComfyUI launchers.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { localFiles, rootPlatform, type Entry, type Listing, type Root } from '../scripts/service';
const isLauncher = (entry: Entry) => entry.kind === 'file' && /[.](sh|desktop|bat|cmd|exe|appimage)$/i.test(entry.name);

export function FilesLauncherPicker({ roots, initialRoot, onChoose, onClose }: {
  roots: Root[];
  initialRoot: string;
  onChoose: (absolutePath: string, root: Root, relativePath: string) => void;
  onClose: () => void;
}) {
  const [rootId, setRootId] = useState(initialRoot || roots[0]?.id || '');
  const [path, setPath] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const root = roots.find(item => item.id === rootId);

  useEffect(() => {
    if (!rootId) return;
    let alive = true;
    setLoading(true);
    setError('');
    localFiles.list(rootId, path).then(result => {
      if (alive) setListing(result);
    }, reason => {
      if (alive) { setListing(null); setError(errorText(reason?.code ?? String(reason))); }
    }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [rootId, path]);

  const select = () => {
    if (!root || !listing || loading || !selected) return;
    const separator = rootPlatform(root) === 'windows' ? '\\' : '/';
    const base = root.path.endsWith('/') || root.path.endsWith(separator)
      ? root.path.slice(0, -1) : root.path;
    const absolute = base + separator + selected.replaceAll('/', separator);
    onChoose(absolute, root, selected);
    onClose();
  };

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}><DialogContent>
    <DialogHeader>
      <DialogTitle>{t('comfyui.launcher_choose')}</DialogTitle>
      <DialogDescription>{t('comfyui.launcher_types')}</DialogDescription>
    </DialogHeader>
    <Stack gap={2}>
      <NativeSelect value={rootId} aria-label={t('comfyui.managed_location')} onChange={event => {
        setRootId(event.currentTarget.value); setPath(''); setSelected(null); setListing(null);
      }}>
        {roots.map(item => <option key={item.id} value={item.id} disabled={item.online === false}>{item.name}{item.device ? ` · ${item.device}` : ''}</option>)}
      </NativeSelect>
      <Row gap={2} align="center">
        <Button size="sm" icon="arrowUp" variant="outline" disabled={!path || loading}
          onClick={() => { setPath(path.split('/').slice(0, -1).join('/')); setSelected(null); }}>
          {t('comfyui.folder_up')}
        </Button>
        <TypographyMuted>{root?.path}{path ? `/${path}` : ''}</TypographyMuted>
      </Row>
      {loading && <Spinner label={t('files.loading')} />}
      {error && <Alert tone="err" icon="warning">{error}</Alert>}
      {!loading && listing && <Stack h={260} overflow="scroll-y">
        <ItemGroup label={t('comfyui.launcher_choose')}>
          {listing.entries.filter(item => item.kind === 'directory' || isLauncher(item)).map(item =>
            <Item key={item.path} active={selected === item.path}
              onClick={() => {
                if (item.kind === 'directory') { setPath(item.path); setSelected(null); }
                else setSelected(item.path);
              }}>
              <ItemMedia icon={item.kind === 'directory' ? 'folder' : 'file'} />
              <ItemContent><ItemTitle>{item.name}</ItemTitle></ItemContent>
            </Item>)}
        </ItemGroup>
        {!listing.entries.some(item => item.kind === 'directory' || isLauncher(item)) &&
          <TypographyMuted>{t('comfyui.launcher_empty')}</TypographyMuted>}
      </Stack>}
    </Stack>
    <DialogFooter>
      <Button onClick={onClose}>{t('common.cancel')}</Button>
      <Button icon="check" variant="primary" disabled={!root || !listing || loading || !selected} onClick={select}>{t('music.use')}</Button>
    </DialogFooter>
  </DialogContent></Dialog>;
}
