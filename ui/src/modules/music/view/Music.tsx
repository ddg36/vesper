// Music tab: the person's music folder, searched and played in the browser
// (the tab stays mounted, so music goes on in other tabs), with the system's
// media keys (Media Session), cover art and tag editing.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import { clock, matches, nextIndex, previousIndex, type Repeat } from '../scripts/queue';
import './music.css';

interface Track { path: string; folder: string; name: string; title: string | null; artist: string | null; album: string | null; genre: string | null; track: number | null; seconds: number | null; picture: boolean }
interface Library { root: string | null; tracks: Track[]; scanning: { done: number; total: number } | null }

const src = (kind: 'file' | 'art', path: string) => `/api/music/${kind}?path=${encodeURIComponent(path)}`;
const label = (tr: Track) => tr.title || tr.name.replace(/\.[^.]+$/, '');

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
  const [query, setQuery] = useState('');
  const [queue, setQueue] = useState<Track[]>([]);
  const [at, setAt] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState({ now: 0, total: 0 });
  const [volume, setVolume] = useState(0.8);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<Repeat>('off');
  const [editing, setEditing] = useState<Track | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [slow, setSlow] = useState(false);
  const reload = () => api<Library>('/music/library').then(l => { setLib(l); setSlow(false); }, () => setLib({ root: null, tracks: [], scanning: null }));
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'music_changed') reload(); }); }, []);
  // While the tags are read in the background, the list fills in by itself.
  useEffect(() => {
    if (!lib?.scanning) return;
    const timer = setTimeout(reload, 2000);
    return () => clearTimeout(timer);
  }, [lib]);

  const current = queue[at];
  const shown = (lib?.tracks ?? []).filter(tr => !query.trim() || matches(tr, query));
  const play = (list: Track[], index: number) => { setQueue(list); setAt(index); };
  const step = (forward: boolean) => {
    const next = forward ? nextIndex(at, queue.length, repeat, shuffle) : previousIndex(at, queue.length);
    if (next === null) { setPlaying(false); return; }
    if (next === at) { audio.current!.currentTime = 0; audio.current!.play(); } else setAt(next);
  };
  useEffect(() => { if (audio.current && current) audio.current.play().catch(() => {}); }, [current?.path]);
  useEffect(() => { if (audio.current) audio.current.volume = volume; }, [volume]);
  // The system's media keys and lock screen.
  useEffect(() => {
    const session = (navigator as any).mediaSession;
    if (!session || !current) return;
    session.metadata = new (window as any).MediaMetadata({ title: label(current), artist: current.artist ?? '', album: current.album ?? '', artwork: current.picture ? [{ src: src('art', current.path) }] : [] });
    session.setActionHandler('play', () => audio.current?.play());
    session.setActionHandler('pause', () => audio.current?.pause());
    session.setActionHandler('nexttrack', () => step(true));
    session.setActionHandler('previoustrack', () => step(false));
  }, [current?.path, at, queue, repeat, shuffle]);

  // A request that never answers (the backend restarted under it) must not spin forever.
  useEffect(() => { if (lib) return; const timer = setTimeout(() => setSlow(true), 15_000); return () => clearTimeout(timer); }, [lib]);
  if (!lib) {
    return (
      <Stack grow align="center" justify="center" gap={2}>
        <Spinner />
        {slow && <><TypographyMuted>{t('music.no_answer')}</TypographyMuted><Button icon="refresh" onClick={() => { setSlow(false); reload(); }}>{t('music.retry')}</Button></>}
      </Stack>
    );
  }
  if (!lib.root) return <Stack grow align="center" justify="center"><Folder onChosen={reload} /></Stack>;
  return (
    <Stack gap={0} className="vesper-music">
      <Row gap={2} wrap className="vesper-music-bar">
        <Input type="search" value={query} placeholder={t('music.search', { count: lib.tracks.length })} aria-label={t('music.search_label')} onInput={(e: any) => setQuery(e.currentTarget.value)} />
        <Button size="sm" icon="play" disabled={!shown.length} onClick={() => play(shown, shuffle ? Math.floor(Math.random() * shown.length) : 0)}>{t('music.play_all')}</Button>
        <Spacer />
        <TypographyMuted>{lib.root}</TypographyMuted>
      </Row>
      {lib.scanning && (
        <Stack gap={1} className="vesper-music-scan">
          <TypographyMuted>{t('music.scanning', { done: lib.scanning.done, total: lib.scanning.total })}</TypographyMuted>
          <Progress value={lib.scanning.done} max={Math.max(1, lib.scanning.total)} />
        </Stack>
      )}
      <div class="vesper-music-list">
        {shown.map((tr, i) => (
          <Item key={tr.path} active={current?.path === tr.path} onClick={() => play(shown, i)} title={tr.path}>
            {tr.picture ? <img class="vesper-music-thumb" src={src('art', tr.path)} alt="" loading="lazy" /> : <Icon name="music" size={18} />}
            <ItemContent>
              <ItemTitle>{label(tr)}</ItemTitle>
              <ItemDescription>{[tr.artist, tr.album].filter(Boolean).join(' · ') || tr.folder}</ItemDescription>
            </ItemContent>
            <ItemActions>
              {tr.seconds !== null && <TypographyMuted>{clock(tr.seconds)}</TypographyMuted>}
              <Button iconOnly size="sm" variant="ghost" icon="tag" title={t('music.edit_tags')} onClick={(e: Event) => { e.stopPropagation(); setEditing(tr); }} />
            </ItemActions>
          </Item>
        ))}
      </div>
      {current && (
        <Stack gap={1} className="vesper-music-player">
          <Row gap={2}>
            {current.picture ? <img class="vesper-music-cover" src={src('art', current.path)} alt="" /> : <Icon name="music" size={28} />}
            <Stack gap={0} grow>
              <strong class="vesper-music-now">{label(current)}</strong>
              <TypographyMuted>{[current.artist, current.album].filter(Boolean).join(' · ')}</TypographyMuted>
            </Stack>
            <Toggle size="sm" pressed={shuffle} onPressedChange={setShuffle} title={t('music.shuffle')} aria-label={t('music.shuffle')}><Icon name="shuffle" size={14} /></Toggle>
            <Button iconOnly size="sm" variant="ghost" icon="skip-back" title={t('music.previous')} onClick={() => step(false)} />
            <Button iconOnly variant="primary" icon={playing ? 'pause' : 'play'} title={t(playing ? 'music.pause' : 'music.play')} onClick={() => (playing ? audio.current?.pause() : audio.current?.play())} />
            <Button iconOnly size="sm" variant="ghost" icon="skip-forward" title={t('music.next')} onClick={() => step(true)} />
            <Button size="sm" variant="ghost" icon="repeat" title={t(`music.repeat_${repeat}`)} className={repeat === 'off' ? '' : 'vesper-music-on'}
              onClick={() => setRepeat(r => (r === 'off' ? 'all' : r === 'all' ? 'one' : 'off'))}>{repeat === 'one' ? '1' : ''}</Button>
          </Row>
          <Row gap={2}>
            <TypographyMuted>{clock(time.now)}</TypographyMuted>
            <Stack grow gap={0}>
              <Slider value={[time.now]} min={0} max={Math.max(1, time.total)} step={1} label={t('music.position')} format={(v: number) => clock(v)}
                onValueChange={([v]: number[]) => { if (audio.current) audio.current.currentTime = v; }} />
            </Stack>
            <TypographyMuted>{clock(time.total)}</TypographyMuted>
            <Icon name="volume" size={14} />
            <Stack gap={0} className="vesper-music-volume">
              <Slider value={[Math.round(volume * 100)]} min={0} max={100} step={5} label={t('music.volume')} onValueChange={([v]: number[]) => setVolume(v / 100)} />
            </Stack>
          </Row>
        </Stack>
      )}
      <audio ref={audio} src={current ? src('file', current.path) : undefined} preload="metadata"
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => step(true)}
        onTimeUpdate={(e: any) => setTime({ now: e.currentTarget.currentTime, total: e.currentTarget.duration || 0 })} />
      {editing && <TagEditor track={editing} onClose={() => setEditing(null)} onSaved={reload} />}
    </Stack>
  );
}
