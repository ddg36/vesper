// Local music folder picker. Rust lists the folders on the machine that hosts
// Vesper (Windows, Linux, or WSL); no browser file upload or fake path picker.
// The UI is composed entirely from Vesper basics, per docs/ARCHITECTURE.md.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';

type Directory = { name: string; path: string };
type Listing = { path: string; parent: string | null; folders: Directory[]; places: Directory[] };

function placeName(name: string): string {
 if (name === 'home') return t('music.place_home');
 if (name === 'music') return t('music.place_music');
 if (name === 'filesystem') return t('music.place_filesystem');
 if (name === 'mnt') return t('music.place_mnt');
 return name;
}

export function FolderPicker({ initialPath, onClose, onChoose }: {
 initialPath: string;
 onClose: () => void;
 onChoose: (path: string) => Promise<void>;
}) {
 const [requested, setRequested] = useState(initialPath.trim());
 const [listing, setListing] = useState<Listing | null>(null);
 const [loading, setLoading] = useState(true);
 const [saving, setSaving] = useState(false);
 const [error, setError] = useState<string | null>(null);

 useEffect(() => {
  let cancelled = false;
  setLoading(true);
  setError(null);
  const query = requested ? `?path=${encodeURIComponent(requested)}` : '';
  api<Listing>(`/music/folders${query}`).then(data => {
   if (!cancelled) setListing(data);
  }, (err) => {
   if (!cancelled) { setListing(null); setError(err.code || 'music.bad_folder'); }
  }).finally(() => { if (!cancelled) setLoading(false); });
  return () => { cancelled = true; };
 }, [requested]);

 const navigate = (path: string) => { if (!saving) setRequested(path); };
 const choose = async () => {
  if (!listing || loading || saving) return;
  setSaving(true);
  setError(null);
  try { await onChoose(listing.path); onClose(); }
  catch (err: any) { setError(err.code || 'music.bad_folder'); }
  finally { setSaving(false); }
 };

 return (
  <DialogContent open onOpenChange={(open: boolean) => { if (!open && !saving) onClose(); }} className="vesper-music-picker">
   <DialogHeader>
    <DialogTitle>{t('music.browse_title')}</DialogTitle>
    <DialogDescription>{t('music.browse_description')}</DialogDescription>
   </DialogHeader>
   {listing && <Stack gap={2}>
    <TypographyMuted>{t('music.quick_locations')}</TypographyMuted>
    <Row gap={1} wrap>
     {listing.places.map(place => (
      <Button key={place.path} size="sm" variant="secondary" icon="folder" onClick={() => navigate(place.path)} disabled={saving} active={place.path === listing.path}>
       {placeName(place.name)}
      </Button>
     ))}
    </Row>
   </Stack>}
   <Stack gap={2}>
    <Row gap={2} align="center">
     <Button size="sm" variant="outline" icon="arrowUp" disabled={!listing?.parent || loading || saving} onClick={() => listing?.parent && navigate(listing.parent)}>
      {t('music.parent_folder')}
     </Button>
     <TypographyMuted className="vesper-music-picker-path">{listing?.path || requested || t('music.place_home')}</TypographyMuted>
    </Row>
    {loading && <Spinner label={t('music.loading_folders')} />}
    {!loading && listing && <ItemGroup label={t('music.browse_title')} className="vesper-music-picker-list">
     {listing.folders.map(folder => (
      <Item key={folder.path} title={folder.path} onClick={() => navigate(folder.path)}>
       <ItemMedia icon="folder" />
       <ItemContent><ItemTitle>{folder.name}</ItemTitle></ItemContent>
      </Item>
     ))}
     {listing.folders.length === 0 && <TypographyMuted>{t('music.no_subfolders')}</TypographyMuted>}
    </ItemGroup>}
    {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
    {!loading && !listing && <Button size="sm" variant="secondary" onClick={() => navigate('')}>{t('music.place_home')}</Button>}
   </Stack>
   <DialogFooter>
    <Button onClick={onClose} disabled={saving}>{t('common.cancel')}</Button>
    <Button variant="primary" icon="check" disabled={!listing || loading || saving} onClick={choose}>
     {saving ? t('music.saving_folder') : t('music.use')}
    </Button>
   </DialogFooter>
  </DialogContent>
 );
}
