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
import { FlyoutMenu } from '/ui/components/basics/flyout-menu/FlyoutMenu.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { SimpleImage, ImageMusicCover } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onNavigate, takeLink, type Link } from '../../../navigate';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import { createEngine, type Engine, type Rack, type StretchEngine } from '../scripts/engine';
import type { Cue } from '../scripts/cues';
import { folderTree, hours, label, sortTracks, summary, type GroupBy, type Sort, type Track } from '../scripts/library';
import { clock, matches, nextInQueue, previousInQueue, type Repeat } from '../scripts/queue';
import { useMusicState } from '../scripts/state';
import { onMusicPlayback, takeMusicPlayback, type MusicPlaybackRequest } from '../scripts/playback';
import { FolderBrowser, GroupBrowser } from './Browse';
import { FolderPicker } from './FolderPicker';
import { RackPanel } from './RackPanel';
import { Studio } from './Studio';
import { artSrc, TrackList, type TrackActions } from './TrackList';
import './music.css';

interface Library { root: string | null; tracks: Track[]; scanning: { done: number; total: number } | null }
type View = 'library' | 'folders' | 'flyout' | GroupBy | 'studio';

const VIEWS: { id: View; icon: string }[] = [
 { id: 'library', icon: 'music' }, { id: 'folders', icon: 'folder' }, { id: 'flyout', icon: 'menu' }, { id: 'album', icon: 'layers' },
 { id: 'artist', icon: 'user' }, { id: 'genre', icon: 'tag' }, { id: 'studio', icon: 'chart' },
];
const SORTS: Sort[] = ['path', 'title', 'artist', 'album'];
const REPEATS: Repeat[] = ['off', 'all', 'one'];
const KEEP_EVERY = 5;
const RESUME_MARGIN = 5;
const SEEK_STEP = 5;
const QUEUE_ROW = 44;
type SleepTimer = { mode: 'minutes'; minutes: number; deadline: number } | { mode: 'track' } | null;

const fileSrc = (path: string) => `/api/music/file?path=${encodeURIComponent(path)}`;
const typing = (e: KeyboardEvent) =>!!(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable="true"], [role="slider"], [role="menuitem"], [role="dialog"]');

function Folder({ onChosen }: { onChosen: () => void }) {
 const [path, setPath] = useState('');
 const [pickerOpen, setPickerOpen] = useState(false);
 const [saving, setSaving] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const choose = async (folder: string) => {
  setError(null);
  setSaving(true);
  try {
   await api('/music/config', { path: folder }, 'PUT');
   onChosen();
  } catch (err: any) {
   setError(err.code || 'music.bad_folder');
   throw err;
  } finally { setSaving(false); }
 };
 return (
 <>
  <Empty className="vesper-music-setup">
   <EmptyHeader><EmptyMedia icon="music" /><EmptyTitle>{t('music.choose')}</EmptyTitle></EmptyHeader>
   <EmptyDescription>{t('music.choose_about')}</EmptyDescription>
   <Stack gap={3} w="fill" className="vesper-music-setup-actions">
    <Button variant="primary" icon="folder" onClick={() => setPickerOpen(true)} disabled={saving}>
     {t('music.browse')}
    </Button>
    <TypographyMuted>{t('music.manual_path')}</TypographyMuted>
    <Row as="form" gap={2} wrap onSubmit={(e: Event) => { e.preventDefault(); choose(path.trim()).catch(() => {}); }}>
     <Input className="vesper-music-setup-input" value={path} placeholder={t('music.path_example')}
       aria-label={t('music.folder')} onInput={(e: any) => setPath(e.currentTarget.value)} />
     <Button type="submit" disabled={!path.trim() || saving}>{t('music.use')}</Button>
    </Row>
   </Stack>
   {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
  </Empty>
  {pickerOpen && <FolderPicker initialPath={path} onClose={() => setPickerOpen(false)} onChoose={choose} />}
 </>
 );
}

function TagEditor({ track, onClose, onSaved }: { track: Track; onClose: () => void; onSaved: () => void }) {
 const [tags, setTags] = useState({ title: track.title?? '', artist: track.artist?? '', album: track.album?? '', genre: track.genre?? '' });
 const [error, setError] = useState<string | null>(null);
 const field = (key: keyof typeof tags) => (
 <Input value={tags[key]} placeholder={t(`music.${key}`)} aria-label={t(`music.${key}`)} onInput={(e: any) => setTags({...tags, [key]: e.currentTarget.value })} />
 );
 return (
 <DialogContent open onOpenChange={onClose}>
 <DialogHeader><DialogTitle>{track.name}</DialogTitle></DialogHeader>
 <Stack gap={2}>{field('title')}{field('artist')}{field('album')}{field('genre')}</Stack>
 {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
 <DialogFooter>
 <Button onClick={onClose}>{t('common.cancel')}</Button>
 <Button variant="primary" onClick={() => api('/music/tags', { path: track.path,...tags }, 'PUT').then(() => { onSaved(); onClose(); }, e => setError(e.code))}>{t('common.save')}</Button>
 </DialogFooter>
 </DialogContent>
 );
}

function QueuePanel({ queue, at, onPlay, onRemove, onClose }: {
 queue: Track[];
 at: number;
 onPlay: (index: number) => void;
 onRemove: (index: number) => void;
 onClose: () => void;
}) {
 const listRef = useRef<HTMLDivElement>(null);
 const [scroll, setScroll] = useState({ top: 0, height: 260 });
 const offset = Math.max(0, at);
 const total = Math.max(0, queue.length - offset);
 const first = Math.max(0, Math.floor(scroll.top / QUEUE_ROW) - 4);
 const last = Math.min(total, Math.ceil((scroll.top + scroll.height) / QUEUE_ROW) + 4);
 const visible = queue.slice(offset + first, offset + last);
 const upcoming = Math.max(0, queue.length - at - 1);

 useEffect(() => {
  const el = listRef.current;
  if (!el) return;
  const update = () => setScroll({ top: el.scrollTop, height: el.clientHeight });
  update();
  const observer = new ResizeObserver(update);
  observer.observe(el);
  return () => observer.disconnect();
 }, [queue.length, offset]);

 return (
  <Stack gap={2} className="vesper-music-queue-panel">
   <Row gap={2} align="center" justify="between">
    <Stack gap={0} minW={0}>
     <strong>{t('music.queue')}</strong>
     <TypographyMuted>{t('music.queue_up_next', { count: upcoming })}</TypographyMuted>
    </Stack>
    <Button iconOnly size="sm" variant="ghost" icon="close" title={t('common.close')} aria-label={t('common.close')} onClick={onClose} />
   </Row>
   <Stack gap={0} overflow="scroll-y" className="vesper-music-queue-list" elRef={listRef}
    onScroll={(e: any) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
    <div className="vesper-music-queue-rows" style={{ height: `${total * QUEUE_ROW}px` }}>
     {visible.map((track, i) => {
      const index = offset + first + i;
      const active = index === at;
      return (
       <Row key={track.path} as="div" h={QUEUE_ROW} gap={2}
        className={`vesper-music-queue-row${active ? ' is-current' : ''}`}
        style={{ top: `${(first + i) * QUEUE_ROW}px` }} title={track.path}
        aria-current={active ? 'true' : undefined} onClick={() => onPlay(index)}>
        <Icon name={active ? 'play' : 'music'} size={14} />
        <Stack as="span" gap={0} grow minW={0} className="vesper-music-queue-row-text">
         <strong>{label(track)}</strong>
         <TypographyMuted>{[track.artist, track.album].filter(Boolean).join(' · ') || track.folder || track.path}</TypographyMuted>
        </Stack>
        <TypographyMuted>{track.seconds !== null ? clock(track.seconds) : ''}</TypographyMuted>
        {!active && <Button iconOnly size="sm" variant="ghost" icon="close" title={t('music.queue_remove')} aria-label={t('music.queue_remove')}
         onClick={(e: Event) => { e.stopPropagation(); onRemove(index); }} />}
       </Row>
      );
     })}
    </div>
   </Stack>
   {upcoming === 0 && <TypographyMuted>{t('music.queue_empty')}</TypographyMuted>}
  </Stack>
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
 const [activeCue, setActiveCue] = useState<{ path: string; cue: Cue; loop: boolean } | null>(null);
 const restoring = useRef(false);
 const [playing, setPlaying] = useState(false);
 const [time, setTime] = useState({ now: 0, total: 0 });
 const [engine, setEngine] = useState<Engine | null>(null);
 const [studio, setStudio] = useState<Track | null>(null);
 const [editing, setEditing] = useState<Track | null>(null);
 const [confirm, setConfirm] = useState<{ kind: 'track' | 'folder'; path: string } | null>(null);
 const [notice, setNotice] = useState<string | null>(null);
 const [rackOpen, setRackOpen] = useState(false);
 const [queueOpen, setQueueOpen] = useState(false);
 const [speedOpen, setSpeedOpen] = useState(false);
 const [speedDraft, setSpeedDraft] = useState('1');
 const [sleepTimer, setSleepTimer] = useState<SleepTimer>(null);
 const [sleepNow, setSleepNow] = useState(Date.now());
 const [inView, setInView] = useState(true);
 const [flyoutArmed, setFlyoutArmed] = useState(false);
 const audio = useRef<HTMLAudioElement>(null);
 const box = useRef<HTMLDivElement>(null);
 const engineRef = useRef<Engine | null>(null);
 const keptAt = useRef(0);
 const cueEnding = useRef<string | null>(null);
 const sleepTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

 const reload = () => api<Library>('/music/library').then(l => { setLib(l); setSlow(false); }, () => setLib({ root: null, tracks: [], scanning: null }));
 useEffect(() => { reload(); return onEvent(e => { if (e.type === 'music_changed') reload(); }); }, []);
 useEffect(() => {
 if (!lib?.scanning) return;
 const timer = setTimeout(reload, 2000);
 return () => clearTimeout(timer);
 }, [lib]);
 useEffect(() => { if (lib) return; const timer = setTimeout(() => setSlow(true), 15_000); return () => clearTimeout(timer); }, [lib]);

 const current = queue[at] as Track | undefined;
 // Emit for bell widget — null means hide. Only when music active widget shows.
 useEffect(() => {
 const detail = current? { path: current.path, title: label(current), now: time.now, total: time.total, playing, repeat: prefs.repeat, folderOnly: prefs.folderOnly, shuffle: prefs.shuffle } : null;
 (window as any).__vesper_last_music = detail;
 window.dispatchEvent(new CustomEvent('vesper:music_now', { detail }));
 }, [current?.path, time.now, time.total, playing, prefs.repeat, prefs.folderOnly, prefs.shuffle]);
 useEffect(() => {
 if (!lib?.root) {
 (window as any).__vesper_last_music = null;
 window.dispatchEvent(new CustomEvent('vesper:music_now', { detail: null }));
 }
 }, [lib?.root]);
 const [navTarget, setNavTarget] = useState<{ workspace?: string; path?: string } | null>(null);

 useEffect(() => {
 const handleNav = (link: Link | null) => {
 if (!link || link.view !== 'music') return;
 const sub = link.id === 'ai' ? 'library' : link.id;
 if (sub && VIEWS.some(v => v.id === sub)) {
 setPrefs({ view: sub as View });
 }
 if (link.data?.workspace !== undefined || link.data?.path) {
 setNavTarget({ workspace: link.data?.workspace, path: link.data?.path });
 }
 };
 handleNav(takeLink('music'));
 return onNavigate(handleNav);
 }, []);

 const favorites = new Set(music.favorites);
 const shown = (lib?.tracks?? []).filter(tr => (!query.trim() || matches(tr, query)) && (!favoritesOnly || favorites.has(tr.path)));
 const sorted = sortTracks(shown, prefs.sort);
 const view: View = VIEWS.some(v => v.id === prefs.view)? (prefs.view as View) : 'library';

 const play = (list: Track[], index: number, cue?: Cue, loop = false) => {
 const selected = list[index];
 if (cue && selected) setActiveCue({ path: selected.path, cue, loop });
 else setActiveCue(null);
 if (selected && selected.path === current?.path) {
  if (cue && audio.current) { audio.current.currentTime = cue.start; audio.current.play().catch(() => {}); }
  else audio.current?.play().catch(() => {});
 }
 setQueue(list);
 setAt(index);
 };
 useEffect(() => {
   if (!navTarget?.path || !lib?.tracks.length) return;
   const track = lib.tracks.find(item => item.path === navTarget.path);
   if (!track) return;
   play([track], 0);
   setNavTarget(null);
 }, [navTarget?.path, lib?.tracks]);

 // Music owns the only audio transport. Requests from ComfyUI and other tabs
 // select a real library track (or a newly generated one not yet indexed).
 // Start playback in the original click event to keep browser user activation.
 const externalRequest = useRef<() => void>(() => {});
 externalRequest.current = () => {
   if (!lib?.root) return;
   const request = takeMusicPlayback();
   if (!request?.path) return;
   const paths = [...new Set((request.playlist ?? []).filter(Boolean))];
   if (!paths.includes(request.path)) paths.unshift(request.path);
   const playlist = paths.map(path => lib.tracks.find(track => track.path === path) ?? {
     path, name: path.split('/').pop() ?? path, folder: path.split('/').slice(0, -1).join('/'),
     title: null, artist: null, album: null, genre: null, track: null,
     year: null, seconds: null, picture: false,
   } satisfies Track);
   const index = playlist.findIndex(track => track.path === request.path);
   play(playlist, index);
   if (audio.current && current?.path !== request.path) {
     audio.current.src = fileSrc(request.path);
     audio.current.load();
     void audio.current.play().catch(() => {});
   }
 };
 useEffect(() => onMusicPlayback(() => externalRequest.current()), []);
 useEffect(() => {
   if (lib?.root) externalRequest.current();
 }, [lib?.root, lib?.tracks]);

 const keep = () => {
 const a = audio.current;
 if (!a ||!current ||!Number.isFinite(a.duration)) return;
 keptAt.current = a.currentTime;
 music.setPosition(current.path, a.currentTime);
 };
 const step = (forward: boolean, keepPlace = true) => {
 setActiveCue(null);
 cueEnding.current = null;
 const next = forward? nextInQueue(queue, at, prefs.repeat, prefs.shuffle, prefs.folderOnly) : previousInQueue(queue, at, prefs.folderOnly);
 if (next === null) { audio.current?.pause(); return; }
 if (keepPlace) keep();
 if (next === at && audio.current) { audio.current.currentTime = 0; audio.current.play().catch(() => {}); } else setAt(next);
 };
 const togglePlay = () => {
 const a = audio.current;
 if (!a ||!current) return;
 if (a.paused) a.play().catch(() => {}); else a.pause();
 };
 const setSpeed = (value: number) => {
  if (!Number.isFinite(value)) return;
  setPrefs({ speed: Math.round(Math.max(0.5, Math.min(2, value)) * 100) / 100 });
 };
 const applySpeedDraft = () => {
  const raw = speedDraft.trim();
  if (raw && Number.isFinite(Number(raw))) setSpeed(Number(raw.replace(',', '.')));
  else setSpeedDraft(String(prefs.speed));
 };
 const jump = (delta: number) => {
  const a = audio.current;
  if (!a) return;
  const cue = activeCue && activeCue.path === current?.path ? activeCue.cue : null;
  const minimum = cue?.start ?? 0;
  const duration = Number.isFinite(a.duration) ? a.duration : time.total;
  const maximum = cue ? cue.end : Math.max(minimum, duration || minimum);
  a.currentTime = Math.max(minimum, Math.min(maximum, a.currentTime + delta));
 };
 const clearSleepTimeout = () => {
  if (sleepTimeout.current !== null) { clearTimeout(sleepTimeout.current); sleepTimeout.current = null; }
 };
 const cancelSleepTimer = () => { clearSleepTimeout(); setSleepTimer(null); };
 const setSleepMinutes = (minutes: number) => {
  clearSleepTimeout();
  const deadline = Date.now() + minutes * 60_000;
  setSleepTimer({ mode: 'minutes', minutes, deadline });
  sleepTimeout.current = setTimeout(() => {
   sleepTimeout.current = null;
   if (audio.current) audio.current.pause();
   setActiveCue(null);
   cueEnding.current = null;
   setPlaying(false);
   setSleepTimer(null);
  }, minutes * 60_000);
 };
 const sleepAfterTrack = () => { clearSleepTimeout(); setSleepTimer({ mode: 'track' }); };
 useEffect(() => {
  if (!sleepTimer || sleepTimer.mode !== 'minutes') return;
  setSleepNow(Date.now());
  const timer = setInterval(() => setSleepNow(Date.now()), 1000);
  return () => clearInterval(timer);
 }, [sleepTimer?.mode, sleepTimer?.mode === 'minutes' ? sleepTimer.deadline : null]);
 useEffect(() => () => { if (sleepTimeout.current !== null) clearTimeout(sleepTimeout.current); }, []);
 const closePlayer = () => {
 cancelSleepTimer();
 const a = audio.current;
 if (a) { a.pause(); a.currentTime = 0; }
 setActiveCue(null);
 cueEnding.current = null;
 setPlaying(false);
 setQueue([]);
 setAt(-1);
 setTime({ now: 0, total: 0 });
 music.setLast(null);
 };
 const removeQueued = (index: number) => {
 if (index <= at || index >= queue.length) return;
 setQueue(list => list.filter((_, i) => i !== index));
 };

 const playNext = (tr: Track) => {
 if (!current) { play([tr], 0); return; }
 if (tr.path === current.path) return;
 const rest = queue.filter((q, i) => i === at || q.path!== tr.path);
 const here = rest.indexOf(current);
 rest.splice(here + 1, 0, tr);
 setQueue(rest);
 setAt(here);
 };

 const activate = () => {
 if (!audio.current) return;
 if (!engineRef.current) {
  engineRef.current = createEngine(audio.current, prefs.stretchEngine);
  engineRef.current.setRack(prefs.rack);
  engineRef.current.setSpeed(prefs.speed);
  setEngine(engineRef.current);
 }
 const instance = engineRef.current;
 instance.activate().then(issue => {
  if (issue) {
   setPrefs({ stretchEngine: 'soundtouch' });
   setNotice(t(issue));
  } else instance.setPlaying(!audio.current?.paused);
 }).catch(error => {
  console.warn('[Vesper music] Audio engine activation failed.', error);
  setNotice(t('music.stretch_signalsmith_failed'));
 });
 };
 const chooseStretchEngine = async (next: StretchEngine) => {
  setNotice(null);
  if (engineRef.current) {
   const issue = await engineRef.current.setStretchEngine(next);
   if (issue) { setPrefs({ stretchEngine: 'soundtouch' }); setNotice(t(issue)); return; }
  }
  setPrefs({ stretchEngine: next });
 };
 const trackLoadedForEngine = () => {
  const instance = engineRef.current;
  if (!instance) return;
  void instance.loadTrack().then(issue => {
   if (issue) { setPrefs({ stretchEngine: 'soundtouch' }); setNotice(t(issue)); }
  });
 };
 useEffect(() => { engine?.setRack(prefs.rack); }, [engine, prefs.rack]);
 useEffect(() => {
 if (!audio.current) return;
 audio.current.volume = prefs.volume;
 audio.current.muted = prefs.muted;
 }, [prefs.volume, prefs.muted,!!lib?.root]);
 useEffect(() => {
  if (engine) engine.setSpeed(prefs.speed);
  else if (audio.current) audio.current.playbackRate = prefs.speed;
 }, [engine, prefs.speed, current?.path, !!lib?.root]);
 useEffect(() => {
  setSpeedDraft(String(prefs.speed));
 }, [prefs.speed, speedOpen]);
 useEffect(() => {
 if (!audio.current ||!current) return;
 if (restoring.current) { restoring.current = false; return; }
 audio.current.play().catch(() => {});
 }, [current?.path]);
 useEffect(() => { if (current) music.setLast(current.path); }, [current?.path]);
 const restored = useRef(false);
 useEffect(() => {
 if (restored.current ||!lib ||!music.loaded || at!== -1) return;
 restored.current = true;
 const i = music.last? sorted.findIndex(tr => tr.path === music.last) : -1;
 if (i < 0) return;
 restoring.current = true;
 setQueue(sorted);
 setAt(i);
 }, [lib, music.loaded]);

 useEffect(() => {
 const timer = setInterval(() => setInView(!!box.current?.offsetParent), 400);
 return () => clearInterval(timer);
 }, []);
 const scanning = Boolean(lib?.scanning);
 useEffect(() => {
 setFlyoutArmed(false);
 if (view!== 'flyout') return;
 const timer = setTimeout(() => setFlyoutArmed(true), 0);
 return () => clearTimeout(timer);
 }, [view, scanning, Boolean(notice)]);
 const latest = useRef({ step, togglePlay, current, busy: false });
 latest.current = { step, togglePlay, current, busy:!!(editing || confirm) };
 useEffect(() => {
 const session = (navigator as any).mediaSession;
 if (!session ||!current) return;
 session.metadata = new (window as any).MediaMetadata({ title: label(current), artist: current.artist?? '', album: current.album?? '', artwork: current.picture? [{ src: artSrc(current.path) }] : [] });
 session.setActionHandler('play', () => audio.current?.play());
 session.setActionHandler('pause', () => audio.current?.pause());
 session.setActionHandler('nexttrack', () => latest.current.step(true));
 session.setActionHandler('previoustrack', () => latest.current.step(false));
 }, [current?.path]);
 useEffect(() => {
 const onKey = (e: KeyboardEvent) => {
 const a = audio.current;
 const now = latest.current;
 if (!a ||!now.current || now.busy || e.ctrlKey || e.metaKey || e.altKey || typing(e) ||!box.current?.offsetParent) return;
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
 // Controls coming from bell widget — basics only, stop + repeat + folder repeat
 const latestPrefs = useRef(prefs);
 latestPrefs.current = prefs;
 useEffect(() => {
 const onSeek = (e: Event) => { const v = (e as CustomEvent).detail?.value; if (audio.current && typeof v === 'number') audio.current.currentTime = v; };
 const onToggle = () => latest.current.togglePlay();
 const onPrev = () => latest.current.step(false);
 const onNext = () => latest.current.step(true);
 const onStop = () => { cancelSleepTimer(); setActiveCue(null); cueEnding.current = null; if (audio.current) { audio.current.pause(); audio.current.currentTime = 0; } setPlaying(false); };
 const onRepeat = () => {
 const cur = latestPrefs.current.repeat;
 const next = REPEATS[(REPEATS.indexOf(cur) + 1) % REPEATS.length];
 setPrefs({ repeat: next });
 };
 const onFolder = () => setPrefs({ folderOnly: !latestPrefs.current.folderOnly });
 const onShuffle = () => setPrefs({ shuffle: !latestPrefs.current.shuffle });
 window.addEventListener('vesper:music_seek', onSeek as EventListener);
 window.addEventListener('vesper:music_toggle', onToggle as EventListener);
 window.addEventListener('vesper:music_prev', onPrev as EventListener);
 window.addEventListener('vesper:music_next', onNext as EventListener);
 window.addEventListener('vesper:music_stop', onStop as EventListener);
 window.addEventListener('vesper:music_repeat', onRepeat as EventListener);
 window.addEventListener('vesper:music_folder', onFolder as EventListener);
 window.addEventListener('vesper:music_shuffle', onShuffle as EventListener);
 return () => {
 window.removeEventListener('vesper:music_seek', onSeek as EventListener);
 window.removeEventListener('vesper:music_toggle', onToggle as EventListener);
 window.removeEventListener('vesper:music_prev', onPrev as EventListener);
 window.removeEventListener('vesper:music_next', onNext as EventListener);
 window.removeEventListener('vesper:music_stop', onStop as EventListener);
 window.removeEventListener('vesper:music_repeat', onRepeat as EventListener);
 window.removeEventListener('vesper:music_folder', onFolder as EventListener);
 window.removeEventListener('vesper:music_shuffle', onShuffle as EventListener);
 };
 }, []);

 const move = (paths: string[], to: string, copy: boolean) =>
 api<{ done: number; failed: string[] }>('/music/action', { action: copy? 'copy' : 'move', paths, destination: to }, 'POST')
.then(r => setNotice(r.failed.length? t('music.move_failed', { count: r.failed.length }) : null), e => setNotice(errorText(e.code)));
 const remove = () => {
 if (!confirm) return Promise.resolve();
 const { kind, path } = confirm;
 return api(kind === 'track'? '/music/file/delete' : '/music/folder/delete', { path }, 'POST')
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
 const playCue = (tr: Track, cue: Cue, loop = false) => {
  const i = sorted.findIndex(x => x.path === tr.path);
  if (i >= 0) play(sorted, i, cue, loop);
  else play([tr], 0, cue, loop);
 };
 const toggleCueLoop = (tr: Track, cue: Cue) => {
  const active = activeCue && activeCue.path === tr.path && activeCue.cue.id === cue.id ? activeCue : null;
  if (!active) { playCue(tr, cue, true); return; }
  const loop = !active.loop;
  cueEnding.current = null;
  setActiveCue({ ...active, loop });
  const a = audio.current;
  if (loop && a?.paused) {
   if (a.currentTime < cue.start || a.currentTime >= cue.end) a.currentTime = cue.start;
   a.play().catch(() => {});
  }
 };
 const playFromFolder = (path: string) => {
 const tr = shown.find(x => x.path === path);
 if (!tr) return;
 const list = sortTracks(shown.filter(x => x.folder === tr.folder), 'path');
 play(list, list.indexOf(tr));
 };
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
 <Stack gap={0} h="fill" className="vesper-music" elRef={box}>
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
 <Button size="sm" icon="play" disabled={!sorted.length} onClick={() => play(sorted, prefs.shuffle? Math.floor(Math.random() * sorted.length) : 0)}>{t('music.play_all')}</Button>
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
 <Stack gap={0} grow><Alert tone="err" icon="warning">{notice}</Alert></Stack>
 <Button iconOnly size="sm" variant="ghost" icon="close" title={t('music.dismiss')} aria-label={t('music.dismiss')} onClick={() => setNotice(null)} />
 </Row>
 )}
 <Stack gap={0} grow className="vesper-music-main">
 {view === 'library' && <TrackList tracks={sorted} current={current?.path} favorites={favorites} actions={actions(sorted)} />}
 {view === 'folders' && (
 <FolderBrowser tracks={shown} current={current?.path} favorites={favorites} actions={actions} folder={folder} setFolder={setFolder}
 mode={prefs.mode} setMode={mode => setPrefs({ mode })} onMove={move} onDeleteFolder={path => setConfirm({ kind: 'folder', path })} />
 )}
 {view === 'flyout' && (
 <Stack gap={0} h="fill" contain className="vesper-music-flyout">
 <FlyoutMenu fill open={inView && flyoutArmed} onOpenChange={() => {}} onSelectFile={(item: { id: string }) => playFromFolder(item.id)}
 items={inView && flyoutArmed? folderTree(shown, tr => (tr.seconds === null? undefined : clock(tr.seconds))) : []}>
 <Row gap={2} class="vesper-music-flyout-head">
 <Icon name="folder" size={16} /><strong>{t('music.root')}</strong><TypographyMuted>{t('music.flyout_hint')}</TypographyMuted>
 </Row>
 </FlyoutMenu>
 </Stack>
 )}
 {(view === 'album' || view === 'artist' || view === 'genre') && (
 <GroupBrowser key={view} tracks={shown} current={current?.path} favorites={favorites} actions={actions} by={view} />
 )}
 {view === 'studio' && (
 <Studio track={studio?? current?? null} current={current} time={time.now} rack={prefs.rack} preset={prefs.preset} engine={engine}
 activeCueId={activeCue && activeCue.path === (studio ?? current)?.path ? activeCue.cue.id : null}
 activeCueLoop={!!activeCue && activeCue.path === (studio ?? current)?.path && activeCue.loop}
 onRack={setRack} onListen={listen} onPlayCue={playCue} onToggleCueLoop={toggleCueLoop}
 onSeek={seconds => { if (audio.current) audio.current.currentTime = seconds; }} />
 )}
 </Stack>
 {current && (
 <Stack gap={2} className="vesper-music-player">
 <Row gap={2} minW={0} className="vesper-music-player-head">
 {current.picture? <SimpleImage src={artSrc(current.path)} alt="" className="vesper-music-cover" radius="lg" expandable={true} /> : <Icon name="music" size={28} />}
 <Stack gap={0} grow minW={0} className="vesper-music-meta">
 <strong className="vesper-music-now" title={current.path}>{label(current)}</strong>
 <TypographyMuted>{[current.artist, current.album].filter(Boolean).join(' · ') || current.folder}</TypographyMuted>
 </Stack>
 <Button iconOnly size="sm" variant="ghost" icon="close" title={t('common.close')} aria-label={t('common.close')} onClick={closePlayer} />
 </Row>
 <Row gap={2} wrap className="vesper-music-player-controls">
 <Row gap={1} className="vesper-music-player-essential">
 <Button iconOnly size="sm" variant="ghost" icon="skip-back" title={t('music.previous')} aria-label={t('music.previous')} onClick={() => step(false)} />
 <Button iconOnly size="sm" variant="ghost" icon="square" title={t('music.stop')} aria-label={t('music.stop')} onClick={() => { cancelSleepTimer(); setActiveCue(null); cueEnding.current = null; if (audio.current) { audio.current.pause(); audio.current.currentTime = 0; } setPlaying(false); }} />
 <Button iconOnly variant="primary" icon={playing? 'pause' : 'play'} title={t(playing? 'music.pause' : 'music.play')} aria-label={t(playing? 'music.pause' : 'music.play')} onClick={togglePlay} />
 <Button iconOnly size="sm" variant="ghost" icon="skip-forward" title={t('music.next')} aria-label={t('music.next')} onClick={() => step(true)} />
 </Row>
 <Row gap={1} wrap className="vesper-music-player-extra">
 <Toggle size="sm" pressed={favorites.has(current.path)} onPressedChange={() => music.toggleFavorite(current.path)}
 title={t(favorites.has(current.path)? 'music.unfavorite' : 'music.favorite')} aria-label={t('music.favorite')}><Icon name="heart" size={14} /></Toggle>
 <Toggle size="sm" pressed={prefs.shuffle} onPressedChange={(v: boolean) => setPrefs({ shuffle: v })} title={t('music.shuffle')} aria-label={t('music.shuffle')}><Icon name="shuffle" size={14} /></Toggle>
 <Toggle size="sm" pressed={prefs.folderOnly} onPressedChange={(v: boolean) => setPrefs({ folderOnly: v })} title={t('music.folder_only')} aria-label={t('music.folder_only')}><Icon name="folder" size={14} /></Toggle>
 <Popover open={speedOpen} onOpenChange={setSpeedOpen} className="vesper-music-quick-tools">
 <PopoverTrigger>
 <Button iconOnly size="sm" variant="ghost" icon="clock" title={t('music.quick_tools')} aria-label={t('music.quick_tools')} className={speedOpen || prefs.speed !== 1 ? 'vesper-music-on' : ''} />
 </PopoverTrigger>
 <PopoverContent align="end" className="vesper-music-quick-tools-pop">
  <Stack gap={3} className="vesper-music-quick-tools-panel">
   <Row gap={2} align="center" justify="between">
    <strong>{t('music.quick_tools')}</strong>
    <TypographyMuted>{prefs.speed}×</TypographyMuted>
   </Row>
   <Stack gap={1}>
    <TypographyMuted>{t('music.stretch_engine')}</TypographyMuted>
    <NativeSelect value={prefs.stretchEngine} aria-label={t('music.stretch_engine')}
      onChange={(e: any) => void chooseStretchEngine(e.currentTarget.value as StretchEngine)}>
     <option value="soundtouch">{t('music.stretch_soundtouch')}</option>
     <option value="signalsmith">{t('music.stretch_signalsmith')}</option>
    </NativeSelect>
    <TypographyMuted>{t('music.stretch_signalsmith_hint')}</TypographyMuted>
   </Stack>
   <Stack gap={1}>
    <TypographyMuted>{t('music.speed')}</TypographyMuted>
    <Row gap={1} wrap>
     {[0.5, 0.75, 1, 1.25, 1.5, 2].map(speed => (
      <Button key={speed} size="sm" variant={prefs.speed === speed ? 'primary' : 'ghost'} onClick={() => setSpeed(speed)}>{speed}×</Button>
     ))}
    </Row>
    <Row gap={2} align="center">
     <Stack gap={0} grow minW={0}><TypographyMuted>{t('music.speed_manual')}</TypographyMuted></Stack>
     <Input className="vesper-music-speed-input" type="number" min={0.5} max={2} step={0.05} value={speedDraft}
      aria-label={t('music.speed_manual')} onInput={(e: any) => setSpeedDraft(e.currentTarget.value)} onBlur={applySpeedDraft}
      onKeyDown={(e: any) => { if (e.key === 'Enter') { e.preventDefault(); applySpeedDraft(); e.currentTarget.blur(); } }} />
    </Row>
   </Stack>
   <Stack gap={1}>
    <TypographyMuted>{t('music.quick_seek')}</TypographyMuted>
    <Row gap={1} wrap>
     {[-30, -10, -5, 5, 10, 30].map(delta => (
      <Button key={delta} size="sm" variant="ghost" title={t(delta < 0 ? 'music.seek_back' : 'music.seek_forward', { seconds: Math.abs(delta) })}
       aria-label={t(delta < 0 ? 'music.seek_back' : 'music.seek_forward', { seconds: Math.abs(delta) })}
       onClick={() => jump(delta)}>{delta > 0 ? '+' : ''}{delta}s</Button>
     ))}
    </Row>
   </Stack>
   <Stack gap={1} className="vesper-music-sleep-timer">
    <TypographyMuted>{t('music.sleep_timer')}</TypographyMuted>
    <Row gap={1} wrap>
     {[15, 30, 60].map(minutes => (
      <Button key={minutes} size="sm" variant={sleepTimer?.mode === 'minutes' && sleepTimer.minutes === minutes ? 'primary' : 'ghost'}
       onClick={() => setSleepMinutes(minutes)}>{minutes} min</Button>
     ))}
     <Button size="sm" variant={sleepTimer?.mode === 'track' ? 'primary' : 'ghost'} onClick={sleepAfterTrack}>{t('music.sleep_after_track')}</Button>
    </Row>
    {sleepTimer ? (
     <Row gap={2} align="center" justify="between">
      <TypographyMuted>{sleepTimer.mode === 'track' ? t('music.sleep_at_end') : t('music.sleep_remaining', { time: clock(Math.max(0, Math.ceil((sleepTimer.deadline - sleepNow) / 1000))) })}</TypographyMuted>
      <Button size="sm" variant="ghost" onClick={cancelSleepTimer}>{t('music.sleep_cancel')}</Button>
     </Row>
    ) : <TypographyMuted>{t('music.sleep_off')}</TypographyMuted>}
   </Stack>
  </Stack>
 </PopoverContent>
 </Popover>
 <Popover open={queueOpen} onOpenChange={setQueueOpen} className="vesper-music-queue">
 <PopoverTrigger>
 <Button iconOnly size="sm" variant="ghost" icon="menu" title={t('music.queue')} aria-label={t('music.queue')} className={queueOpen? 'vesper-music-on' : ''} />
 </PopoverTrigger>
 <PopoverContent align="end" className="vesper-music-queue-pop">
 <QueuePanel queue={queue} at={at}
 onPlay={(index: number) => { setActiveCue(null); cueEnding.current = null; if (index === at) audio.current?.play().catch(() => {}); else setAt(index); setQueueOpen(false); }}
 onRemove={removeQueued} onClose={() => setQueueOpen(false)} />
 </PopoverContent>
 </Popover>
 <Button size="sm" variant="ghost" icon="repeat" title={t(`music.repeat_${prefs.repeat}`)} aria-label={t(`music.repeat_${prefs.repeat}`)} className={prefs.repeat === 'off'? '' : 'vesper-music-on'}
 onClick={() => setPrefs({ repeat: REPEATS[(REPEATS.indexOf(prefs.repeat) + 1) % REPEATS.length] })}>
 {prefs.repeat === 'one'? '1' : null}
 </Button>
 <Popover open={rackOpen} onOpenChange={setRackOpen}>
 <PopoverTrigger>
 <Button iconOnly size="sm" variant="ghost" icon="filter" title={t('music.rack')} aria-label={t('music.rack')} className={rackOpen? 'vesper-music-on' : ''} />
 </PopoverTrigger>
 <PopoverContent align="end" class="vesper-music-rack-pop">
 <RackPanel rack={prefs.rack} preset={prefs.preset} engine={engine} onChange={setRack} />
 </PopoverContent>
 </Popover>
 </Row>
 </Row>
 <Row gap={2} className="vesper-music-player-progress" align="center">
 <TypographyMuted>{clock(time.now)}</TypographyMuted>
 <Stack grow minW={0} gap={0} className="vesper-music-player-seek">
 <Slider value={[time.now]} min={0} max={Math.max(1, time.total)} step={1} label={t('music.position')} format={(v: number) => clock(v)}
 onValueChange={([v]: number[]) => { if (audio.current) audio.current.currentTime = v; }} />
 </Stack>
 <TypographyMuted>{clock(time.total)}</TypographyMuted>
 <Toggle size="sm" pressed={prefs.muted} onPressedChange={(v: boolean) => setPrefs({ muted: v })} title={t(prefs.muted? 'music.unmute' : 'music.mute')} aria-label={t('music.mute')}><Icon name="volume" size={14} /></Toggle>
 <Stack gap={0} className="vesper-music-volume">
 <Slider value={[Math.round(prefs.volume * 100)]} min={0} max={100} step={5} label={t('music.volume')} onValueChange={([v]: number[]) => setPrefs({ volume: v / 100, muted: false })} />
 </Stack>
 </Row>
 </Stack>
 )}
 <audio ref={audio} src={current? fileSrc(current.path) : undefined} preload="metadata"
 onPlay={() => { cueEnding.current = null; setPlaying(true); activate(); }}
 onPause={() => { setPlaying(false); engineRef.current?.setPlaying(false); if (cueEnding.current) return; keep(); }}
 onEnded={() => {
  if (sleepTimer?.mode === 'track') {
   cancelSleepTimer(); setActiveCue(null); cueEnding.current = null;
   if (current) music.setPosition(current.path, null);
   setPlaying(false);
   return;
  }
  setActiveCue(null); cueEnding.current = null; if (current) music.setPosition(current.path, null); step(true, false);
 }}
 onLoadedMetadata={(e: any) => {
 const a = e.currentTarget as HTMLAudioElement;
 const cue = activeCue && activeCue.path === current?.path ? activeCue.cue : null;
 const kept = current? music.positions[current.path] : undefined;
 if (cue && cue.start >= 0 && cue.start < a.duration) a.currentTime = cue.start;
 else if (kept && kept >= RESUME_MARGIN && kept <= a.duration - RESUME_MARGIN) a.currentTime = kept;
 keptAt.current = a.currentTime;
 trackLoadedForEngine();
 }}
 onSeeked={(e: any) => { engineRef.current?.seek((e.currentTarget as HTMLAudioElement).currentTime); }}
 onTimeUpdate={(e: any) => {
 const a = e.currentTarget as HTMLAudioElement;
 const cue = activeCue && activeCue.path === current?.path ? activeCue.cue : null;
 if (cue && cueEnding.current === cue.id) return;
 if (cue && current && a.currentTime >= cue.end) {
  if (sleepTimer?.mode === 'track') {
   cueEnding.current = cue.id;
   const end = Math.min(cue.end, a.duration || cue.end);
   a.currentTime = end; a.pause();
   cancelSleepTimer(); setActiveCue(null);
   music.setPosition(current.path, null); setPlaying(false);
   setTime({ now: end, total: a.duration || 0 });
   return;
  }
  if (activeCue.loop) {
   a.currentTime = cue.start;
   keptAt.current = cue.start;
   setTime({ now: cue.start, total: a.duration || 0 });
   return;
  }
  cueEnding.current = cue.id;
  const end = Math.min(cue.end, a.duration || cue.end);
  a.currentTime = end;
  a.pause();
  music.setPosition(current.path, null);
  setPlaying(false);
  setActiveCue(null);
  setTime({ now: end, total: a.duration || 0 });
  return;
 }
 setTime({ now: a.currentTime, total: a.duration || 0 });
 if (!a.paused && Math.abs(a.currentTime - keptAt.current) >= KEEP_EVERY) keep();
 }} />
 {editing && <TagEditor track={editing} onClose={() => setEditing(null)} onSaved={reload} />}
 {confirm && (
 <AlertDialog open onOpenChange={() => setConfirm(null)}>
 <AlertDialogContent>
 <AlertDialogHeader>
 <AlertDialogTitle>{t(confirm.kind === 'track'? 'music.delete_track_title' : 'music.delete_folder_title', { name: confirm.path.split('/').pop()?? '' })}</AlertDialogTitle>
 <AlertDialogDescription>{confirm.kind === 'track'? t('music.delete_track_about') : t('music.delete_folder_about', { count: inFolder(confirm.path) })}</AlertDialogDescription>
 </AlertDialogHeader>
 <AlertDialogFooter>
 <AlertDialogCancel onClick={() => setConfirm(null)}>{t('common.cancel')}</AlertDialogCancel>
 <AlertDialogAction danger onClick={remove}>{t('music.delete')}</AlertDialogAction>
 </AlertDialogFooter>
 </AlertDialogContent>
 </AlertDialog>
 )}
 </Stack>
 );
}
