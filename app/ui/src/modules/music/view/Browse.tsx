// Browsing the library: by folder (breadcrumb, sub-folders as a list or a
// grid, tracks dropped on a folder move there — Ctrl copies), and by album /
// artist / genre (a card per group with its cover; a click opens it).
import { Fragment } from 'preact';
import { useState } from 'preact/hooks';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from '/ui/components/basics/breadcrumb/Breadcrumb.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card } from '/ui/components/basics/card/Card.tsx';
import { SimpleImage, ImageMusicCover } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Item, ItemContent, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { folderView, groups, type GroupBy, type Track } from '../scripts/library';
import { artSrc, TrackList, type TrackActions } from './TrackList';

type Props = { tracks: Track[]; current: string | undefined; favorites: Set<string>; actions: (list: Track[]) => TrackActions };

function DropTarget({ path, onDrop, children, className }: { path: string; onDrop: (paths: string[], to: string, copy: boolean) => void; children: any; className: string }) {
  const [over, setOver] = useState(false);
  return (
    <div class={`${className}${over ? ' is-drop' : ''}`}
      onDragOver={(e: DragEvent) => { if (e.dataTransfer?.types.includes('application/x-vesper-track')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e: DragEvent) => { e.preventDefault(); setOver(false); const p = e.dataTransfer?.getData('application/x-vesper-track'); if (p) onDrop([p], path, e.ctrlKey || e.metaKey); }}>
      {children}
    </div>
  );
}

export function FolderBrowser({ tracks, current, favorites, actions, folder, setFolder, mode, setMode, onMove, onDeleteFolder }: Props & {
  folder: string; setFolder: (f: string) => void; mode: 'list' | 'grid'; setMode: (m: 'list' | 'grid') => void;
  onMove: (paths: string[], to: string, copy: boolean) => void; onDeleteFolder: (path: string) => void;
}) {
  const view = folderView(tracks, folder);
  console.debug('[music:folder-debug]', { folder, inputTracks: tracks.length, inputFolders: [...new Set(tracks.map(t => t.folder))].slice(0, 20), folders: view.folders.length, visibleTracks: view.tracks.length });
  const parts = folder ? folder.split('/') : [];
  return (
    <Stack gap={2} grow className="vesper-music-browse">
      <Row gap={2} wrap>
        <DropTarget path="" onDrop={onMove} className="vesper-music-crumbs">
          <Breadcrumb><BreadcrumbList>
            <BreadcrumbItem><BreadcrumbLink onClick={(e: Event) => { e.preventDefault(); setFolder(''); }}>{t('music.root')}</BreadcrumbLink></BreadcrumbItem>
            {parts.map((part, i) => (
              <Fragment key={i}>
                <BreadcrumbSeparator />
                <BreadcrumbItem>{i === parts.length - 1 ? <BreadcrumbPage>{part}</BreadcrumbPage>
                  : <BreadcrumbLink onClick={(e: Event) => { e.preventDefault(); setFolder(parts.slice(0, i + 1).join('/')); }}>{part}</BreadcrumbLink>}</BreadcrumbItem>
              </Fragment>
            ))}
          </BreadcrumbList></Breadcrumb>
        </DropTarget>
        <Spacer />
        {folder && <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('music.delete_folder')} onClick={() => onDeleteFolder(folder)} />}
        <ToggleGroup value={mode} onValueChange={(v: string | null) => v && setMode(v as 'list' | 'grid')}>
          <ToggleGroupItem value="list" title={t('music.as_list')} aria-label={t('music.as_list')}><Icon name="menu" size={14} /></ToggleGroupItem>
          <ToggleGroupItem value="grid" title={t('music.as_grid')} aria-label={t('music.as_grid')}><Icon name="grid" size={14} /></ToggleGroupItem>
        </ToggleGroup>
      </Row>
      {view.folders.length > 0 && (
        <Stack gap={1} className={mode === 'grid' ? 'vesper-music-folders is-grid' : 'vesper-music-folders'}>
          {view.folders.map(f => (
            <DropTarget key={f.path} path={f.path} onDrop={onMove} className="vesper-music-folder">
              <Item
                onClick={() => setFolder(f.path)}
                title={f.path}
                className={`vesper-music-folder-item${mode === 'grid' ? ' is-grid' : ''}`}
              >
                <Icon name="folder" size={mode === 'grid' ? 32 : 16} />
                {mode === 'grid' ? (
                  <ItemContent>
                    <ItemTitle>{f.name}</ItemTitle>
                    <TypographyMuted>{t('music.tracks_count', { count: f.count })}</TypographyMuted>
                  </ItemContent>
                ) : (
                  <>
                    <ItemContent><ItemTitle>{f.name}</ItemTitle></ItemContent>
                    <TypographyMuted className="vesper-music-folder-count">{t('music.tracks_count', { count: f.count })}</TypographyMuted>
                  </>
                )}
              </Item>
            </DropTarget>
          ))}
        </Stack>
      )}
      {view.tracks.length > 0 && <TrackList tracks={view.tracks} current={current} favorites={favorites} actions={actions(view.tracks)} mode={mode} />}
      {!view.folders.length && !view.tracks.length && <TypographyMuted>{t('music.empty_folder')}</TypographyMuted>}
    </Stack>
  );
}

export function GroupBrowser({ tracks, current, favorites, actions, by }: Props & { by: GroupBy }) {
  const [open, setOpen] = useState<string | null>(null);
  const list = groups(tracks, by);
  const name = (n: string) => (n.startsWith('\u0000') ? t('music.pending') : n || t('music.unknown'));
  const chosen = open !== null ? list.find(g => g.name === open) : undefined;
  if (chosen) {
    return (
      <Stack gap={2} className="vesper-music-browse">
        <Row gap={2}>
          <Button size="sm" variant="ghost" icon="chevron-up" onClick={() => setOpen(null)}>{t(`music.all_${by}s`)}</Button>
          <strong>{name(chosen.name)}</strong>
          <TypographyMuted>{t('music.tracks_count', { count: chosen.tracks.length })}</TypographyMuted>
        </Row>
        <TrackList tracks={chosen.tracks} current={current} favorites={favorites} actions={actions(chosen.tracks)} />
      </Stack>
    );
  }
  return (
    <Stack gap={3} grow overflow="scroll-y" className="vesper-music-groups">
      {list.map(g => {
        const cover = g.tracks.find(tr => tr.picture);
        return (
          <Card key={g.name} onClick={() => setOpen(g.name)} title={name(g.name)} className="vesper-music-group">
            {cover? <ImageMusicCover path={cover.path} radius="md" expandable={false} style={{width:"100%",height:"auto"}} /> : <Row as="span" gap={0} align="center" justify="center" className="vesper-music-group-empty"><Icon name={by === 'artist'? 'user' : by === 'genre'? 'tag' : 'music'} size={28} /></Row>}
            <strong>{name(g.name)}</strong>
            <TypographyMuted>{t('music.tracks_count', { count: g.tracks.length })}</TypographyMuted>
          </Card>
        );
      })}
    </Stack>
  );
}
