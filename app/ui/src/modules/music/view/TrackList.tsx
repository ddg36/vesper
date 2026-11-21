// A list of tracks that stays fast with thousands: only the rows in view
// are drawn. A row plays on click, drags (to move it into a folder) and has
// its menu on right click or on its ⋯ button.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '/ui/components/basics/context-menu/ContextMenu.tsx';
import { Card, CardContent, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { DropdownMenuItem, DropdownMenuSeparator } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { ImageMusicCover, ImageMusicThumb } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Grid, Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { EmptyMedia } from '/ui/components/basics/empty/Empty.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { label, type Track } from '../scripts/library';
import { clock } from '../scripts/queue';

export const artSrc = (path: string) => `/api/music/art?path=${encodeURIComponent(path)}`;

export interface TrackActions {
  onPlay: (index: number) => void;
  onFavorite: (t: Track) => void;
  onTags: (t: Track) => void;
  onStudio: (t: Track) => void;
  onDelete: (t: Track) => void;
  onPlayNext: (t: Track) => void;
}

const ROW = 52;
const OVERSCAN = 8;

/** Same actions and right-click behavior in both layouts. */
function TrackContext({ track, index, favorite, actions, children }: {
  track: Track; index: number; favorite: boolean; actions: TrackActions; children: any;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <DropdownMenuItem icon="play" onClick={() => actions.onPlay(index)}>{t('music.play')}</DropdownMenuItem>
        <DropdownMenuItem icon="skip-forward" onClick={() => actions.onPlayNext(track)}>{t('music.play_next')}</DropdownMenuItem>
        <DropdownMenuItem icon="heart" onClick={() => actions.onFavorite(track)}>{t(favorite ? 'music.unfavorite' : 'music.favorite')}</DropdownMenuItem>
        <DropdownMenuItem icon="tag" onClick={() => actions.onTags(track)}>{t('music.edit_tags')}</DropdownMenuItem>
        <DropdownMenuItem icon="chart" onClick={() => actions.onStudio(track)}>{t('music.open_studio')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem danger icon="trash" onClick={() => actions.onDelete(track)}>{t('music.delete_track')}</DropdownMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

const dragTrack = (e: DragEvent, path: string) => {
  e.dataTransfer?.setData('application/x-vesper-track', path);
  e.dataTransfer?.setData('text/plain', path);
};

function TrackRow({ track, index, active, favorite, actions }: { track: Track; index: number; active: boolean; favorite: boolean; actions: TrackActions }) {
  return (
    <TrackContext track={track} index={index} favorite={favorite} actions={actions}>
      <Row as="div" gap={3} className={`vesper-music-row${active ? ' is-active' : ''}`} style={{ top: `${index * ROW}px` }} draggable
        onDragStart={(e: DragEvent) => dragTrack(e, track.path)}
        onClick={() => actions.onPlay(index)} title={track.path}>
        {track.picture ? <ImageMusicThumb path={track.path} size={36} radius="sm" /> : <Row as="span" gap={0} align="center" justify="center" className="vesper-music-thumb is-empty"><Icon name="music" size={16} /></Row>}
        <Stack as="span" gap={0} grow className="vesper-music-row-text">
          <strong>{label(track)}</strong>
          <span>{[track.artist, track.album].filter(Boolean).join(' · ') || track.folder || '—'}</span>
        </Stack>
        {favorite && <Row as="span" gap={0} w="hug" className="vesper-music-fav"><Icon name="heart" size={14} /></Row>}
        <Row as="span" gap={0} w="hug" className="vesper-music-time">{track.seconds !== null ? clock(track.seconds) : ''}</Row>
      </Row>
    </TrackContext>
  );
}

// Grid cards are virtualized by row, just like the compact list. Keeping a
// fixed card height lets even very large folders scroll without mounting
// thousands of cover images. CSS owns the card sizing/layout, not a new basic.
const GRID_MIN = 184;
const GRID_GAP = 12;
const GRID_CARD_H = 282;
const GRID_ROW = GRID_CARD_H + GRID_GAP;

function TrackGrid({ tracks, current, favorites, actions }: {
  tracks: Track[]; current: string | undefined; favorites: Set<string>; actions: TrackActions;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ top: 0, height: 800, width: 800 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const css = getComputedStyle(el);
      setViewport(v => ({ ...v, height: el.clientHeight, width: el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight) }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const columns = Math.max(1, Math.floor((viewport.width + GRID_GAP) / (GRID_MIN + GRID_GAP)));
  const totalRows = Math.ceil(tracks.length / columns);
  const firstRow = Math.max(0, Math.floor(viewport.top / GRID_ROW) - 2);
  const lastRow = Math.min(totalRows, Math.ceil((viewport.top + viewport.height) / GRID_ROW) + 2);
  const visible = tracks.slice(firstRow * columns, lastRow * columns);

  return (
    <Stack gap={0} grow overflow="scroll-y" className="vesper-music-list vesper-music-grid-scroll" elRef={box}
      onScroll={(e: any) => setViewport(v => ({ ...v, top: e.currentTarget.scrollTop }))}>
      {firstRow > 0 && <Stack h={firstRow * GRID_ROW} />}
      <Grid gap={3} min="11.5rem" className="vesper-music-tracks-grid">
        {visible.map((track, i) => {
          const index = firstRow * columns + i;
          const favorite = favorites.has(track.path);
          return (
            <TrackContext key={track.path} track={track} index={index} favorite={favorite} actions={actions}>
              <Row w="fill" h={GRID_CARD_H} draggable onDragStart={(e: DragEvent) => dragTrack(e, track.path)}>
                <Card size="sm" selected={track.path === current} favorite={favorite} onClick={() => actions.onPlay(index)}
                  title={track.path} className="vesper-music-tile">
                  {track.picture
                    ? <ImageMusicCover path={track.path} alt={label(track)} radius="md" variant="cover" expandable={false} className="vesper-music-tile-art" />
                    : <Row gap={0} align="center" justify="center" className="vesper-music-tile-art"><EmptyMedia icon="music" /></Row>}
                  <CardContent className="vesper-music-tile-content">
                    <CardTitle className="vesper-music-tile-title">{label(track)}</CardTitle>
                    <TypographyMuted className="vesper-music-tile-artist">{[track.artist, track.album].filter(Boolean).join(' · ') || track.folder || '—'}</TypographyMuted>
                    <Row gap={1} justify="between">
                      <TypographyMuted>{track.seconds === null ? '' : clock(track.seconds)}</TypographyMuted>
                      {favorite && <Icon name="heart" size={14} />}
                    </Row>
                  </CardContent>
                </Card>
              </Row>
            </TrackContext>
          );
        })}
      </Grid>
      {lastRow < totalRows && <Stack h={(totalRows - lastRow) * GRID_ROW} />}
    </Stack>
  );
}

export function TrackList({ tracks, current, favorites, actions, mode = 'list' }: { tracks: Track[]; current: string | undefined; favorites: Set<string>; actions: TrackActions; mode?: 'list' | 'grid' }) {
  if (mode === 'grid') return <TrackGrid tracks={tracks} current={current} favorites={favorites} actions={actions} />;
  const box = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 800 });
  const first = Math.max(0, Math.floor(scroll.top / ROW) - OVERSCAN);
  const last = Math.min(tracks.length, Math.ceil((scroll.top + scroll.height) / ROW) + OVERSCAN);
  return (
    <Stack gap={0} grow overflow="scroll-y" className="vesper-music-list" elRef={box} onScroll={(e: any) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
      <div class="vesper-music-rows" style={{ height: `${tracks.length * ROW}px` }}>
        {tracks.slice(first, last).map((track, i) => (
          <TrackRow key={track.path} track={track} index={first + i} active={track.path === current} favorite={favorites.has(track.path)} actions={actions} />
        ))}
      </div>
    </Stack>
  );
}
