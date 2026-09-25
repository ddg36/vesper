// A list of tracks that stays fast with thousands: only the rows in view
// are drawn. A row plays on click, drags (to move it into a folder) and has
// its menu on right click or on its ⋯ button.
import { useRef, useState } from 'preact/hooks';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '/ui/components/basics/context-menu/ContextMenu.tsx';
import { DropdownMenuItem, DropdownMenuSeparator } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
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

function Row({ track, index, active, favorite, actions }: { track: Track; index: number; active: boolean; favorite: boolean; actions: TrackActions }) {
  const menu = (
    <>
      <DropdownMenuItem icon="play" onClick={() => actions.onPlay(index)}>{t('music.play')}</DropdownMenuItem>
      <DropdownMenuItem icon="skip-forward" onClick={() => actions.onPlayNext(track)}>{t('music.play_next')}</DropdownMenuItem>
      <DropdownMenuItem icon="heart" onClick={() => actions.onFavorite(track)}>{t(favorite ? 'music.unfavorite' : 'music.favorite')}</DropdownMenuItem>
      <DropdownMenuItem icon="tag" onClick={() => actions.onTags(track)}>{t('music.edit_tags')}</DropdownMenuItem>
      <DropdownMenuItem icon="chart" onClick={() => actions.onStudio(track)}>{t('music.open_studio')}</DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem danger icon="trash" onClick={() => actions.onDelete(track)}>{t('music.delete_track')}</DropdownMenuItem>
    </>
  );
  return (
    <ContextMenu>
      <ContextMenuTrigger>
        <div class={`vesper-music-row${active ? ' is-active' : ''}`} style={{ top: `${index * ROW}px` }} draggable
          onDragStart={(e: DragEvent) => { e.dataTransfer?.setData('application/x-vesper-track', track.path); e.dataTransfer?.setData('text/plain', track.path); }}
          onClick={() => actions.onPlay(index)} title={track.path}>
          {track.picture ? <img class="vesper-music-thumb" src={artSrc(track.path)} alt="" loading="lazy" /> : <span class="vesper-music-thumb is-empty"><Icon name="music" size={16} /></span>}
          <span class="vesper-music-row-text">
            <strong>{label(track)}</strong>
            <span>{[track.artist, track.album].filter(Boolean).join(' · ') || track.folder || '—'}</span>
          </span>
          {favorite && <Icon name="heart" size={14} class="vesper-music-fav" />}
          <span class="vesper-music-time">{track.seconds !== null ? clock(track.seconds) : ''}</span>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>{menu}</ContextMenuContent>
    </ContextMenu>
  );
}

export function TrackList({ tracks, current, favorites, actions }: { tracks: Track[]; current: string | undefined; favorites: Set<string>; actions: TrackActions }) {
  const box = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 800 });
  const first = Math.max(0, Math.floor(scroll.top / ROW) - OVERSCAN);
  const last = Math.min(tracks.length, Math.ceil((scroll.top + scroll.height) / ROW) + OVERSCAN);
  return (
    <div class="vesper-music-list" ref={box} onScroll={(e: any) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
      <div class="vesper-music-rows" style={{ height: `${tracks.length * ROW}px` }}>
        {tracks.slice(first, last).map((track, i) => (
          <Row key={track.path} track={track} index={first + i} active={track.path === current} favorite={favorites.has(track.path)} actions={actions} />
        ))}
      </div>
    </div>
  );
}
