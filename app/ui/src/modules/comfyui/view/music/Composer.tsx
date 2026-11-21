// The Composer: a piano roll over the same `.abc` the forge renders. Draw a
// melody and the engine plays it in any style; open a song the forge made and
// its notes are there to move. Nothing here waits for an engine — notes become
// a score and back in Rust, in microseconds — so only the render button spends
// the card. Mirror of score::notes / score::from_notes.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { PianoRoll } from '/ui/components/basics/piano-roll/PianoRoll.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { usePlace } from '../../../../place';
import * as forge from '../../scripts/music/forge';

/// The grid, in pixels. A row is a semitone, a tick is a quarter of the
/// score's own note unit — fine enough for the lengths ABC writes.
const ROW = 14;
const TICK = 6;
/// C3 up to C6: three octaves, which is what a melody and its bass both fit in.
const LOW = 48;
const HIGH = 84;
const ROWS = HIGH - LOW + 1;
/// Half a note unit: fine enough to place a swung note, coarse enough to never
/// land between two places by accident.
const SNAP = 2;
/// The semitones that are black keys, counted from C.
const BLACK = [1, 3, 6, 8, 10];

const isBlack = (midi: number) => BLACK.includes(((midi % 12) + 12) % 12);
const nameOf = (midi: number) => `C${Math.floor(midi / 12) - 1}`;
const rowOf = (midi: number) => (HIGH - midi) * ROW;
const midiAt = (y: number) => HIGH - Math.floor(y / ROW);
const snap = (ticks: number) => Math.max(0, Math.round(ticks / SNAP) * SNAP);

type Drag = { id: number; mode: 'move' | 'size'; grabTick: number; grabMidi: number; from: forge.RollNote };

export function Composer({ songs, open: asked, bpm, busy, onRender }: { songs: forge.Song[]; open?: forge.Song | null; bpm: number; busy: boolean; onRender: (abc: string, title: string) => void }) {
  // A melody drawn by hand is the most expensive thing on this screen to lose,
  // and it is the one thing a reload used to take.
  const [notes, setNotes] = usePlace<forge.RollNote[]>('suno.roll_notes', [], v => Array.isArray(v) && v.every(n => n && typeof (n as forge.RollNote).midi === 'number'));
  const [header, setHeader] = usePlace('suno.roll_header', 'X:1\nM:4/4\nL:1/8\nQ:1/4=120\nK:Dm\n', v => typeof v === 'string');
  const [sheet, setSheet] = useState<forge.Sheet | null>(null);
  const [barTicks, setBarTicks] = useState(32);
  const [beatTicks, setBeatTicks] = useState(8);
  const [picked, setPicked] = useState<number | null>(null);
  const [title, setTitle] = usePlace('suno.roll_title', '', v => typeof v === 'string');
  const [query, setQuery] = useState('');
  const [opening, setOpening] = useState(false);
  const grid = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  // Restored notes carry the ids they were drawn with, so the next one has to
  // continue from the highest of them or two notes would answer to one id.
  const seq = useRef(1);
  seq.current = Math.max(seq.current, ...notes.map(n => n.id + 1), 1);

  // C4 sits comfortably in view on the first paint instead of three octaves down.
  useEffect(() => { grid.current?.scrollTo({ top: rowOf(79) - 40 }); }, []);

  // The tempo belongs to the panel, where every mode shares it, so a roll
  // follows it instead of keeping a second one of its own.
  useEffect(() => {
    if (bpm <= 0) return;
    setHeader(h => h.replace(/^Q:.*$/m, `Q:1/4=${bpm}`));
  }, [bpm]);

  // A song sent here from the detail pane opens by itself, so "open in the
  // Composer" is one press and not a search for what was just chosen.
  useEffect(() => { if (asked) load(asked); }, [asked?.path]);

  // Eight bars of room, and always one spare bar past the last note.
  const bars = Math.max(8, Math.ceil((Math.max(0, ...notes.map(n => n.at + n.len)) + 1) / barTicks) + 1);
  const width = bars * barTicks * TICK;

  // Every change re-writes the score, because writing it is a text operation:
  // what is on screen and what would be rendered never drift apart.
  useEffect(() => {
    const id = setTimeout(() => {
      forge.roll({ abc: header, notes: notes.map(({ midi, at, len }) => ({ midi, at, len })) })
        .then(sh => { setSheet(sh); setBarTicks(sh.bar_ticks); setBeatTicks(sh.beat_ticks); }, () => setSheet(null));
    }, 120);
    return () => clearTimeout(id);
  }, [notes, header]);

  const found = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return [];
    return songs.filter(s => `${s.recipe.title ?? ''} ${s.name}`.toLowerCase().includes(needle)).slice(0, 6);
  }, [query, songs]);

  const load = (song: forge.Song) => {
    setOpening(true);
    setQuery('');
    forge.roll({ abc: song.score }).then(sh => {
      setNotes(sh.notes.map(n => ({ ...n, id: seq.current++ })));
      setHeader(sh.abc);
      setBarTicks(sh.bar_ticks);
      setBeatTicks(sh.beat_ticks);
      // Open where the music is: a roll scrolled to an empty octave looks broken.
      const top = Math.max(...sh.notes.map(n => n.midi), LOW);
      requestAnimationFrame(() => grid.current?.scrollTo({ top: Math.max(0, rowOf(top) - 60) }));
      setTitle(song.recipe.title || song.name.replace(/\.[^.]+$/, ''));
    }).finally(() => setOpening(false));
  };

  const place = (e: PointerEvent) => {
    const box = grid.current!.getBoundingClientRect();
    return { tick: (e.clientX - box.left + grid.current!.scrollLeft) / TICK, midi: midiAt(e.clientY - box.top + grid.current!.scrollTop) };
  };

  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const { tick, midi } = place(e);
    const on = notes.find(n => n.midi === midi && tick >= n.at && tick <= n.at + n.len);
    if (on) {
      // The last few pixels of a note are its handle; the rest moves it.
      const mode = (on.at + on.len - tick) * TICK <= 8 ? 'size' : 'move';
      setPicked(on.id);
      drag.current = { id: on.id, mode, grabTick: tick, grabMidi: midi, from: on };
    } else {
      // Drawing starts a note one beat long and keeps hold of its end, so one
      // gesture places it and sets its length.
      const made: forge.RollNote = { id: seq.current++, midi, at: snap(tick), len: forge.TICKS };
      setNotes(list => [...list, made]);
      setPicked(made.id);
      drag.current = { id: made.id, mode: 'size', grabTick: made.at + made.len, grabMidi: midi, from: made };
    }
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };

  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const { tick, midi } = place(e);
    setNotes(list => list.map(n => {
      if (n.id !== d.id) return n;
      if (d.mode === 'size') return { ...n, len: Math.max(SNAP, snap(tick - n.at)) };
      return { ...n, at: Math.max(0, snap(d.from.at + (tick - d.grabTick))), midi: Math.min(HIGH, Math.max(LOW, d.from.midi + (midi - d.grabMidi))) };
    }));
  };

  const up = () => { drag.current = null; };

  // A note that is selected can be removed, and nothing else answers the key.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (picked === null) return;
      const typing = (e.target as HTMLElement)?.closest('input, textarea');
      if (typing) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        setNotes(list => list.filter(n => n.id !== picked));
        setPicked(null);
        e.preventDefault();
      } else if (e.key === 'Escape') {
        setPicked(null);
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [picked]);

  return (
    <Stack gap={3}>
      <TypographyMuted>{t('suno.compose_about')}</TypographyMuted>

      <Row gap={2} wrap>
        <Input type="search" value={query} placeholder={t('suno.compose_open')} aria-label={t('suno.compose_open')}
          onInput={(e: any) => setQuery(e.currentTarget.value)} />
        <Button disabled={notes.length === 0} onClick={() => { setNotes([]); setPicked(null); }}>{t('suno.compose_clear')}</Button>
      </Row>
      {found.length > 0 && (
        <Stack gap={0} className="vesper-comfyui-music-results">
          {found.map(song => (
            <Row key={song.path} gap={2} className="vesper-comfyui-music-song">
              <Button disabled={opening} onClick={() => load(song)}>{t('suno.compose_load')}</Button>
              <Stack gap={0} grow><span>{song.recipe.title || song.name}</span></Stack>
            </Row>
          ))}
        </Stack>
      )}

      <PianoRoll
        notes={notes}
        picked={picked}
        bars={bars}
        barTicks={barTicks}
        beatTicks={beatTicks}
        width={width}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        gridRef={grid}
      />

      <Row gap={1} wrap>
        <TypographyMuted>{t('suno.compose_notes', { count: notes.length })}</TypographyMuted>
        <Spacer />
        {sheet ? <Badge variant="outline">{sheet.key}</Badge> : null}
        {sheet?.bpm ? <Badge variant="outline">{Math.round(sheet.bpm)} BPM</Badge> : null}
        {sheet ? <Badge variant="outline">{t('suno.bars', { count: sheet.bars })}</Badge> : null}
        {sheet?.seconds ? <Badge variant="blue">{forge.clock(sheet.seconds)}</Badge> : null}
      </Row>

      <Row gap={2}>
        <Input value={title} placeholder={t('suno.compose_title')} aria-label={t('suno.compose_title')}
          onInput={(e: any) => setTitle(e.currentTarget.value)} />
      </Row>

      {sheet && notes.length > 0 ? (
        <Stack gap={1}>
          <div class="vesper-comfyui-music-score">{sheet.abc}</div>
          <Button variant="primary" disabled={busy} onClick={() => onRender(sheet.abc, title.trim() || t('suno.compose_untitled'))}>
            {t('suno.compose_render')}
          </Button>
        </Stack>
      ) : (
        <TypographyMuted>{t('suno.compose_empty')}</TypographyMuted>
      )}
    </Stack>
  );
}
