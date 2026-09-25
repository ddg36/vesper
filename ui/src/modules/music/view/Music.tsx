// Music tab: the person's music folder — the whole library, its folders,
// albums, artists and genres — played in the browser through the audio
// rack, and Studio for one track. The tab stays mounted, so music goes on
// in other tabs. Favorites, preferences and where each track was left
// follow the person (useMusicState); the system's media keys through Media
// Session; Space / ← → / N P while nothing is being typed.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '/ui/components/basics/alert-dialog/AlertDialog.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import { createEngine, type Engine, type Rack } from '../scripts/engine';
import { hours, label, sortTracks, summary, type GroupBy, type Sort, type Track } from '../scripts/library';
import { clock, matches, nextInQueue, previousInQueue, type Repeat } from '../scripts/queue';
import { useMusicState } from '../scripts/state';
import { FolderBrowser, GroupBrowser } from './Browse';
import { RackPanel } from './RackPanel';
import { Studio } from './Studio';
import { artSrc, TrackList, type TrackActions } from './TrackList';
import './music.css';

interface Library { root: string | null; tracks: Track[]; scanning: { done: number; total: number } | null }
type View = 'library' | 'folders' | GroupBy | 'studio';

const VIEWS: { id: View; icon: string }[] = [
  { id: 'library', icon: 'music' }, { id: 'folders', icon: 'folder' }, { id: 'album', icon: 'layers' },
  { id: 'artist', icon: 'user' }, { id: 'genre', icon: 'tag' }, { id: 'studio', icon: 'chart' },
];
const SORTS: Sort[] = ['path', 'title', 'artist', 'album'];
const REPEATS: Repeat[] = ['off', 'all', 'one', 'folder'];
/** How often the playing track's position is kept (seconds). */
const KEEP_EVERY = 5;
/** A kept position is resumed only away from both ends of the track (seconds). */
const RESUME_MARGIN = 5;
const SEEK_STEP = 5;

const fileSrc = (path: string) => `/api/music/file?path=${encodeURIComponent(path)}`;
/** A key belongs to what is focused when that takes text, arrows or menu keys. */
const typing = (e: KeyboardEvent) => !!(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="slider"], [role="menuitem"], [role="dialog"]');

function Folder({ onChosen }: { onChosen: () => void }) {
  const [path, setPath] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Empty>
      <EmptyHeader><EmptyMedia icon="music" /><EmptyTitle>{t('music.choose')}</EmptyTitle></EmptyHeader>
      <EmptyDescription>{t('music.choose_about')}</EmptyDescription>
      <Row as="form" gap={2} wrap onSubmit={(e: Event) => { e.preventDefault(); api('/music/config', { path }, 'PUT').then(onChosen, er => setError(er.code)); }}>
        <Input value={path} placeholder="/home/…/Music" aria-label={t('music.folder')} onInput={(e: any) => setPath(e.currentTarget.value)} />
        <Button type="submit" variant="primary" disabled={!path.trim()}>{t('music.use')}</Button>
      </Row>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
    </Empty>
  );
}

function TagEditor({ track, onClose, onSaved }: { track: Track; onClose: () => void; onSaved: () => void }) {
  const [tags, setTags] = useState({ title: track.title ?? '', artist: track.artist ?? '', album: track.album ?? '', genre: track.genre ?? '' });
  const [error, setError] = useState<string | null>(null);
  const field = (key: keyof typeof tags) => (
    <Input value={tags[key]} placeholder={t(`music.${key}`)} aria-label={t(`music.${key}`)} onInput={(e: any) => setTags({ ...tags, [key]: e.currentTarget.value })} />
  );
  return (
    <DialogContent open onOpenChange={onClose}>
      <DialogHeader><DialogTitle>{track.name}</DialogTitle></DialogHeader>
      <Stack gap={2}>{field('title')}{field('artist')}{field('album')}{field('genre')}</Stack>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <DialogFooter>
        <Button onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" onClick={() => api('/music/tags', { path: track.path, ...tags }, 'PUT').then(() => { onSaved(); onClose(); }, e => setError(e.code))}>{t('common.save')}</Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function Music() {
  const [lib, setLib] = useState<Library | null>(null);
  const [slow, setSlow] = useState(false);
  const music = useMusicState();
  const { prefs, setPrefs } = music;
  const [query, setQuery] = useState('');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [folder, setFolder] = useState('');
  const [queue, setQueue] = useState<Track[]>([]);
  const [at, setAt] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState({ now: 0, total: 0 });
  const [engine, setEngine] = useState<Engine | null>(null);
  const [studio, setStudio] = useState<Track | null>(null);
  const [editing, setEditing] = useState<Track | null>(null);
  const [confirm, setConfirm] = useState<{ kind: 'track' | 'folder'; path: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [rackOpen, setRackOpen] = useState(false);
  const audio = useRef<HTMLAudioElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const keptAt = useRef(0);

  const reload = () => api<Library>('/music/library').then(l => { setLib(l); setSlow(false); }, () => setLib({ root: null, tracks: [], scanning: null }));
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'music_changed') reload(); }); }, []);
  // While the tags are read in the background, the list fills in by itself.
  useEffect(() => {
    if (!lib?.scanning) return;
    const timer = setTimeout(reload, 2000);
    return () => clearTimeout(timer);
  }, [lib]);
  // A request that never answers (the backend restarted under it) must not spin forever.
  useEffect(() => { if (lib) return; const timer = setTimeout(() => setSlow(true), 15_000); return () => clearTimeout(timer); }, [lib]);

  const current = queue[at] as Track | undefined;
  const favorites = new Set(music.favorites);
  const shown = (lib?.tracks ?? []).filter(tr => (!query.trim() || matches(tr, query)) && (!favoritesOnly || favorites.has(tr.path)));
  const sorted = sortTracks(shown, prefs.sort);
  const view: View = VIEWS.some(v => v.id === prefs.view) ? (prefs.view as View) : 'library';

  const play = (list: Track[], index: number) => {
    if (list[index] && list[index].path === current?.path) audio.current?.play().catch(() => {});
    setQueue(list);
    setAt(index);
  };
  /** Keeps where the playing track is, so it resumes there next time. */
  const keep = () => {
    const a = audio.current;
    if (!a || !current || !Number.isFinite(a.duration)) return;
    keptAt.current = a.currentTime;
    music.setPosition(current.path, a.currentTime);
  };
  const step = (forward: boolean, keepPlace = true) => {
    const next = forward ? nextInQueue(queue, at, prefs.repeat, prefs.shuffle) : previousInQueue(queue, at, prefs.repeat);
    if (next === null) { audio.current?.pause(); return; }
    if (keepPlace) keep();
    if (next === at && audio.current) { audio.current.currentTime = 0; audio.current.play().catch(() => {}); } else setAt(next);
  };
  const togglePlay = () => {
    const a = audio.current;
    if (!a || !current) return;
    if (a.paused) a.play().catch(() => {}); else a.pause();
  };
  const playNext = (tr: Track) => {
    if (!current) { play([tr], 0); return; }
    if (tr.path === current.path) return;
    const rest = queue.filter((q, i) => i === at || q.path !== tr.path);
    const here = rest.indexOf(current);
    rest.splice(here + 1, 0, tr);
    setQueue(rest);
    setAt(here);
  };

  /** The rack is built on the first play: browsers allow audio processing only after a gesture. */
  const activate = () => {
    if (!audio.current) return;
    if (!engineRef.current) {
      engineRef.current = createEngine(audio.current);
      engineRef.current.setRack(prefs.rack);
      setEngine(engineRef.current);
    }
    engineRef.current.activate().catch(() => {});
  };
  useEffect(() => { engine?.setRack(prefs.rack); }, [engine, prefs.rack]);
  useEffect(() => {
    if (!audio.current) return;
    audio.current.volume = prefs.volume;
    audio.current.muted = prefs.muted;
  }, [prefs.volume, prefs.muted, !!lib?.root]);
  useEffect(() => { if (audio.current && current) audio.current.play().catch(() => {}); }, [current?.path]);

  // Handlers registered once read the latest render through this.
  const latest = useRef({ step, togglePlay, current, busy: false });
  latest.current = { step, togglePlay, current, busy: !!(editing || confirm) };
  // The system's media keys and lock screen.
  useEffect(() => {
    const session = (navigator as any).mediaSession;
    if (!session || !current) return;
    session.metadata = new (window as any).MediaMetadata({ title: label(current), artist: current.artist ?? '', album: current.album ?? '', artwork: current.picture ? [{ src: artSrc(current.path) }] : [] });
    session.setActionHandler('play', () => audio.current?.play());
    session.setActionHandler('pause', () => audio.current?.pause());
    session.setActionHandler('nexttrack', () => latest.current.step(true));
    session.setActionHandler('previoustrack', () => latest.current.step(false));
  }, [current?.path]);
  // Keys, only while this tab is the one in view (hidden tabs are display: none).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const a = audio.current;
      const now = latest.current;
      if (!a || !now.current || now.busy || e.ctrlKey || e.metaKey || e.altKey || typing(e) || !box.current?.offsetParent) return;
      if (e.key === ' ') now.togglePlay();
      else if (e.key === 'ArrowLeft') a.currentTime = Math.max(0, a.currentTime - SEEK_STEP);
      else if (e.key === 'ArrowRight') a.currentTime = Math.min(a.duration || 0, a.currentTime + SEEK_STEP);
      else if (e.key === 'n' || e.key === 'N') now.step(true);
      else if (e.key === 'p' || e.key === 'P') now.step(false);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const move = (paths: string[], to: string, copy: boolean) =>
    api<{ done: number; failed: string[] }>('/music/action', { action: copy ? 'copy' : 'move', paths, destination: to }, 'POST')
      .then(r => setNotice(r.failed.length ? t('music.move_failed', { count: r.failed.length }) : null), e => setNotice(errorText(e.code)));
  const remove = () => {
    if (!confirm) return Promise.resolve();
    const { kind, path } = confirm;
    return api(kind === 'track' ? '/music/file/delete' : '/music/folder/delete', { path }, 'POST')
      .then(() => { if (kind === 'folder' && (folder === path || folder.startsWith(`${path}/`))) setFolder(path.split('/').slice(0, -1).join('/')); }, e => setNotice(errorText(e.code)))
      .finally(() => setConfirm(null));
  };
  const actions = (list: Track[]): TrackActions => ({
    onPlay: i => play(list, i),
    onFavorite: tr => music.toggleFavorite(tr.path),
    onTags: setEditing,
    onStudio: tr => { setStudio(tr); setPrefs({ view: 'studio' }); },
    onDelete: tr => setConfirm({ kind: 'track', path: tr.path }),
    onPlayNext: playNext,
  });
  const listen = (tr: Track) => { const i = sorted.findIndex(x => x.path === tr.path); if (i >= 0) play(sorted, i); else play([tr], 0); };
  const setRack = (rack: Rack, preset: string) => setPrefs({ rack, preset });

  if (!lib) {
    return (
      <Stack grow align="center" justify="center" gap={2}>
        <Spinner />
        {slow && <><TypographyMuted>{t('music.no_answer')}</TypographyMuted><Button icon="refresh" onClick={() => { setSlow(false); reload(); }}>{t('music.retry')}</Button></>}
      </Stack>
    );
  }
  if (!lib.root) return <Stack grow align="center" justify="center"><Folder onChosen={reload} /></Stack>;
  const total = summary(shown);
  const inFolder = (path: string) => lib.tracks.filter(tr => tr.folder === path || tr.folder.startsWith(`${path}/`)).length;
  return (
    <div class="vesper-music" ref={box}>
      <Row gap={2} wrap className="vesper-music-bar">
        <ToggleGroup value={view} onValueChange={(v: string | null) => v && setPrefs({ view: v })}>
          {VIEWS.map(v => (
            <ToggleGroupItem key={v.id} value={v.id} aria-label={t(`music.view_${v.id}`)} title={t(`music.view_${v.id}`)}>
              <Icon name={v.icon} size={14} /><span class="vesper-music-view-label">{t(`music.view_${v.id}`)}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {view !== 'studio' && (
          <>
            <Input type="search" value={query} placeholder={t('music.search', { count: lib.tracks.length })} aria-label={t('music.search_label')} onInput={(e: any) => setQuery(e.currentTarget.value)} />
            {view === 'library' && (
              <NativeSelect value={prefs.sort} aria-label={t('music.sort')} onChange={(e: any) => setPrefs({ sort: e.currentTarget.value as Sort })}>
                {SORTS.map(o => <option key={o} value={o}>{t(`music.sort_${o}`)}</option>)}
              </NativeSelect>
            )}
            <Toggle size="sm" pressed={favoritesOnly} onPressedChange={setFavoritesOnly} title={t('music.favorites_only')} aria-label={t('music.favorites_only')}><Icon name="heart" size={14} /></Toggle>
            <Button size="sm" icon="play" disabled={!sorted.length} onClick={() => play(sorted, prefs.shuffle ? Math.floor(Math.random() * sorted.length) : 0)}>{t('music.play_all')}</Button>
          </>
        )}
        <Spacer />
        <TypographyMuted title={lib.root}>{t('music.summary', { count: total.count, time: hours(total.seconds), artists: total.artists, albums: total.albums })}</TypographyMuted>
      </Row>
      {lib.scanning && (
        <Stack gap={1} className="vesper-music-scan">
          <TypographyMuted>{t('music.scanning', { done: lib.scanning.done, total: lib.scanning.total })}</TypographyMuted>
          <Progress value={lib.scanning.done} max={Math.max(1, lib.scanning.total)} />
        </Stack>
      )}
      {notice && (
        <Row gap={2} className="vesper-music-notice">
          <Alert tone="err" icon="warning">{notice}</Alert>
          <Button iconOnly size="sm" variant="ghost" icon="close" title={t('music.dismiss')} aria-label={t('music.dismiss')} onClick={() => setNotice(null)} />
        </Row>
      )}
      <div class="vesper-music-main">
        {view === 'library' && <TrackList tracks={sorted} current={current?.path} favorites={favorites} actions={actions(sorted)} />}
        {view === 'folders' && (
          <FolderBrowser tracks={shown} current={current?.path} favorites={favorites} actions={actions} folder={folder} setFolder={setFolder}
            mode={prefs.mode} setMode={mode => setPrefs({ mode })} onMove={move} onDeleteFolder={path => setConfirm({ kind: 'folder', path })} />
        )}
        {(view === 'album' || view === 'artist' || view === 'genre') && (
          <GroupBrowser key={view} tracks={shown} current={current?.path} favorites={favorites} actions={actions} by={view} />
        )}
        {view === 'studio' && (
          <Studio track={studio ?? current ?? null} current={current} time={time.now} rack={prefs.rack} preset={prefs.preset} engine={engine}
            onRack={setRack} onListen={listen} onSeek={seconds => { if (audio.current) audio.current.currentTime = seconds; }} />
        )}
      </div>
      {current && (
        <Stack gap={1} className="vesper-music-player">
          <Row gap={2} wrap>
            {current.picture ? <img class="vesper-music-cover" src={artSrc(current.path)} alt="" /> : <Icon name="music" size={28} />}
            <Stack gap={0} grow className="vesper-music-meta">
              <strong class="vesper-music-now" title={current.path}>{label(current)}</strong>
              <TypographyMuted>{[current.artist, current.album].filter(Boolean).join(' · ') || current.folder}</TypographyMuted>
            </Stack>
            <Toggle size="sm" pressed={favorites.has(current.path)} onPressedChange={() => music.toggleFavorite(current.path)}
              title={t(favorites.has(current.path) ? 'music.unfavorite' : 'music.favorite')} aria-label={t('music.favorite')}><Icon name="heart" size={14} /></Toggle>
            <Toggle size="sm" pressed={prefs.shuffle} onPressedChange={(v: boolean) => setPrefs({ shuffle: v })} title={t('music.shuffle')} aria-label={t('music.shuffle')}><Icon name="shuffle" size={14} /></Toggle>
            <Button iconOnly size="sm" variant="ghost" icon="skip-back" title={t('music.previous')} aria-label={t('music.previous')} onClick={() => step(false)} />
            <Button iconOnly variant="primary" icon={playing ? 'pause' : 'play'} title={t(playing ? 'music.pause' : 'music.play')} aria-label={t(playing ? 'music.pause' : 'music.play')} onClick={togglePlay} />
            <Button iconOnly size="sm" variant="ghost" icon="skip-forward" title={t('music.next')} aria-label={t('music.next')} onClick={() => step(true)} />
            <Button size="sm" variant="ghost" icon="repeat" title={t(`music.repeat_${prefs.repeat}`)} aria-label={t(`music.repeat_${prefs.repeat}`)} className={prefs.repeat === 'off' ? '' : 'vesper-music-on'}
              onClick={() => setPrefs({ repeat: REPEATS[(REPEATS.indexOf(prefs.repeat) + 1) % REPEATS.length] })}>
              {prefs.repeat === 'one' ? '1' : prefs.repeat === 'folder' ? <Icon name="folder" size={12} /> : null}
            </Button>
            <Popover open={rackOpen} onOpenChange={setRackOpen}>
              <PopoverTrigger>
                <Button iconOnly size="sm" variant="ghost" icon="filter" title={t('music.rack')} aria-label={t('music.rack')} className={rackOpen ? 'vesper-music-on' : ''} />
              </PopoverTrigger>
              <PopoverContent align="end" className="vesper-music-rack-pop">
                <RackPanel rack={prefs.rack} preset={prefs.preset} engine={engine} onChange={setRack} />
              </PopoverContent>
            </Popover>
          </Row>
          <Row gap={2}>
            <TypographyMuted>{clock(time.now)}</TypographyMuted>
            <Stack grow gap={0}>
              <Slider value={[time.now]} min={0} max={Math.max(1, time.total)} step={1} label={t('music.position')} format={(v: number) => clock(v)}
                onValueChange={([v]: number[]) => { if (audio.current) audio.current.currentTime = v; }} />
            </Stack>
            <TypographyMuted>{clock(time.total)}</TypographyMuted>
            <Toggle size="sm" pressed={prefs.muted} onPressedChange={(v: boolean) => setPrefs({ muted: v })} title={t(prefs.muted ? 'music.unmute' : 'music.mute')} aria-label={t('music.mute')}><Icon name="volume" size={14} /></Toggle>
            <Stack gap={0} className="vesper-music-volume">
              <Slider value={[Math.round(prefs.volume * 100)]} min={0} max={100} step={5} label={t('music.volume')} onValueChange={([v]: number[]) => setPrefs({ volume: v / 100, muted: false })} />
            </Stack>
          </Row>
        </Stack>
      )}
      <audio ref={audio} src={current ? fileSrc(current.path) : undefined} preload="metadata"
        onPlay={() => { setPlaying(true); activate(); }}
        onPause={() => { setPlaying(false); keep(); }}
        onEnded={() => { if (current) music.setPosition(current.path, null); step(true, false); }}
        onLoadedMetadata={(e: any) => {
          const a = e.currentTarget as HTMLAudioElement;
          const kept = current ? music.positions[current.path] : undefined;
          if (kept && kept >= RESUME_MARGIN && kept <= a.duration - RESUME_MARGIN) a.currentTime = kept;
          keptAt.current = a.currentTime;
        }}
        onTimeUpdate={(e: any) => {
          const a = e.currentTarget as HTMLAudioElement;
          setTime({ now: a.currentTime, total: a.duration || 0 });
          if (!a.paused && Math.abs(a.currentTime - keptAt.current) >= KEEP_EVERY) keep();
        }} />
      {editing && <TagEditor track={editing} onClose={() => setEditing(null)} onSaved={reload} />}
      {confirm && (
        <AlertDialog open onOpenChange={() => setConfirm(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t(confirm.kind === 'track' ? 'music.delete_track_title' : 'music.delete_folder_title', { name: confirm.path.split('/').pop() ?? '' })}</AlertDialogTitle>
              <AlertDialogDescription>{confirm.kind === 'track' ? t('music.delete_track_about') : t('music.delete_folder_about', { count: inFolder(confirm.path) })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setConfirm(null)}>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction danger onClick={remove}>{t('music.delete')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </div>
  );
}
