// AI-Music: a prompt or one of the person's own tracks goes in, a song lands
// in the music folder and the Music tab plays it with no player of its own.
// A remix never touches the audio: the source is read into a score and played
// again by the engine, so the melody survives exactly — which is why swapping
// only the voice turns a song into an instrumental and back. Mirror of
// crate/src/features/comfyui/music/.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '/ui/components/basics/alert-dialog/AlertDialog.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { ButtonGroup } from '/ui/components/basics/button-group/ButtonGroup.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { AdaptiveWorkspace, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { PromptVoiceTranslate } from '../../../../shared/PromptVoiceTranslate.tsx';
import { PromptField } from '/ui/components/basics/composer/PromptField.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import { usePlace } from '../../../../place';
import { label, type Track } from '../../../music/scripts/library';
import * as forge from '../../scripts/music/forge';
import { Composer } from './Composer.tsx';
import { MixPanel } from './MixPanel.tsx';
import { TrackSourcePicker, type TrackSource } from './TrackSourcePicker.tsx';
import { StemsPanel } from './StemsPanel.tsx';
import { Waveform } from './Waveform.tsx';
import './ai-music.css';

const ARRANGEMENT_GENRES = ['all', 'rock', 'pop', 'techno', 'jazz', 'ambient', 'cinematic'] as const;
const ARRANGEMENT_TYPES = ['all', 'instrumental', 'vocal', 'drums', 'synths', 'guitar', 'bass', 'orchestral'] as const;
// Section cues are deliberately English: they are part of the music-engine prompt.
const ARRANGEMENT_TEMPLATES = [
  { id: 'general-build', genre: 'all', type: 'all', content: '[intro: establish the main motif]\n[build-up: gradually add layers]\n[breakdown: strip back to a sparse texture]\n[climax: full arrangement returns]\n[outro: resolve and fade]' },
  { id: 'rock-drums', genre: 'rock', type: 'drums', content: '[intro: restrained drums and cymbal swell]\n[verse: tight kick and snare groove]\n[chorus: open hats and powerful full-kit groove]\n[drum fill: tom run into the next section]\n[outro: final hit with cymbal decay]' },
  { id: 'rock-guitar', genre: 'rock', type: 'guitar', content: '[intro: signature distorted guitar riff]\n[verse: palm-muted rhythm guitar]\n[chorus: wide power chords and doubled guitars]\n[guitar solo: melodic lead with expressive bends]\n[outro: reprise the main riff]' },
  { id: 'pop-vocal', genre: 'pop', type: 'vocal', content: '[intro: bright hook and light percussion]\n[verse: intimate lead vocal, sparse backing]\n[pre-chorus: rising harmony and tension]\n[chorus: wide layered vocals and full beat]\n[bridge: stripped vocal moment]\n[final chorus: added harmonies and ad-libs]\n[outro: memorable hook]' },
  { id: 'pop-drums', genre: 'pop', type: 'drums', content: '[intro: filtered beat]\n[verse: tight kick, clap and closed hats]\n[pre-chorus: add toms and rising percussion]\n[chorus: full punchy pop drums]\n[drum fill: short transition fill]\n[outro: drums drop away]' },
  { id: 'techno-drums', genre: 'techno', type: 'drums', content: '[intro: filtered kick and distant percussion]\n[build-up: add claps, hats and rolling percussion]\n[drop: powerful four-on-the-floor kick and driving hats]\n[breakdown: drums cut out, atmospheric texture remains]\n[second drop: full beat returns with extra percussion]\n[outro: progressively remove drum layers]' },
  { id: 'techno-synths', genre: 'techno', type: 'synths', content: '[intro: dark evolving synth pad]\n[build-up: rising arpeggio and filter sweep]\n[drop: pulsing synth bass and bright lead]\n[breakdown: filtered pad and distant echoes]\n[riser: noise sweep and increasing tension]\n[final drop: full synth layers return]\n[outro: arpeggio fades into ambience]' },
  { id: 'jazz-instrumental', genre: 'jazz', type: 'instrumental', content: '[intro: piano states the theme]\n[head: relaxed swing with walking bass and brushed drums]\n[piano solo: improvisation over the chord changes]\n[ensemble: short collective response]\n[head reprise: theme returns with subtle variations]\n[outro: soft final chord]' },
  { id: 'ambient-synths', genre: 'ambient', type: 'synths', content: '[intro: distant airy pad and soft texture]\n[development: slowly evolving synth harmonics]\n[swelling layer: gradual filter opening]\n[breakdown: reduce to a single sustained texture]\n[climax: warm layered pads reach full width]\n[outro: long, gentle reverb tail]' },
  { id: 'cinematic-orchestral', genre: 'cinematic', type: 'orchestral', content: '[intro: solo cello and low strings]\n[development: repeating ostinato in violas and cellos]\n[build-up: rising strings and French horns]\n[orchestral hit: full ensemble accent with timpani]\n[climax: soaring strings, bold brass and cymbal swells]\n[outro: sustained strings resolve into silence]' },
  { id: 'cinematic-instrumental', genre: 'cinematic', type: 'instrumental', content: '[intro: low drone and distant piano notes]\n[tension: repeating pulse and dissonant strings]\n[build-up: rising brass and percussion]\n[impact: full ensemble hit]\n[aftermath: sparse piano and lingering strings]\n[outro: low drone fades away]' },
  { id: 'general-vocal', genre: 'all', type: 'vocal', content: '[intro: instrumental hook]\n[verse: lead vocal enters with restrained backing]\n[pre-chorus: build tension and harmony]\n[chorus: full arrangement and memorable vocal hook]\n[verse: return to a lighter texture]\n[chorus: fuller harmonies]\n[bridge: contrasting melody and dynamics]\n[final chorus: strongest vocal layers]\n[outro: resolve the main hook]' },
] as const;

const TONE: Record<forge.JobStatus, string> = { queued: 'secondary', running: 'blue', done: 'green', error: 'red' };


type Mode = 'create' | 'remix' | 'mix' | 'compose' | 'stems';

/// A labelled group of controls. The name is a micro-label — small, spaced and
/// muted — so it reads as a heading rather than as another line of text, and
/// the hairline above it does the grouping the eye needs. Anything that used to
/// be a paragraph under the control lives in `hint`, on hover.
function Section({ name, hint, right, children }: { name: string; hint?: string; right?: any; children: any }) {
  return (
    <Stack gap={2} className="vesper-comfyui-music-section">
      <Row gap={2}>
        <span class="vesper-comfyui-music-label" title={hint}>{name}</span>
        <Spacer />
        {right}
      </Row>
      {children}
    </Stack>
  );
}

/// A sampling knob: its name, its value and its track. The Slider only shows a
/// number while it is being dragged, and a parameter whose value is invisible
/// at rest cannot be reasoned about — so the value sits beside the name, and
/// dims while it is still the engine's own.
function Dial({ name, value, base, min, max, step, unit, hint, onChange }: { name: string; value: number; base: number; min: number; max: number; step: number; unit?: string; hint?: string; onChange: (v: number) => void }) {
  const show = (v: number) => (unit ? `${Math.round(v)}${unit}` : v.toFixed(2));
  return (
    <Stack gap={1}>
      <Row gap={2}>
        <span class="vesper-comfyui-music-label" title={hint}>{name}</span>
        <Spacer />
        <span class={value === base ? 'vesper-comfyui-music-dial-value is-default' : 'vesper-comfyui-music-dial-value'}>{show(value)}</span>
      </Row>
      <Slider value={[value]} min={min} max={max} step={step} label={name}
        format={show} onValueChange={([v]: number[]) => onChange(v)} />
    </Stack>
  );
}
/// The engine node's own defaults. A dial left here is left out of the
/// request, so the engine keeps deciding rather than being told its own value.
const DIALS = { temperature: 1.0, top_p: 0.95 };

/// What the panel remembers between visits. Everything a person set by hand is
/// device comfort, which lives in this surface's place — so a prompt written,
/// a voice chosen and a tempo dialled in are still there after a reload. What
/// is live (the queue, the catalogue, a search being typed) is not remembered,
/// and neither is a dropped file, whose name only means anything to the engine
/// that still has it.
const text = (v: unknown) => typeof v === 'string';
const within = (lo: number, hi: number) => (v: unknown) => typeof v === 'number' && v >= lo && v <= hi;
const oneOf = (...all: string[]) => (v: unknown) => typeof v === 'string' && all.includes(v);

export function AiMusic({
  onPlay,
  tracks,
  navTarget,
}: {
  onPlay: (path: string, playlist?: string[]) => void;
  tracks: Track[];
  navTarget?: { workspace?: string; path?: string } | null;
}) {
  const [engines, setEngines] = useState<forge.Engines | null>(null);
  const [jobs, setJobs] = useState<forge.Job[]>([]);
  const [dismissedJobs, setDismissedJobs] = useState<Set<string>>(new Set());

  const activeJobs = useMemo(
    () => jobs.filter(j => (j.status === 'queued' || j.status === 'running') && !dismissedJobs.has(j.id)),
    [jobs, dismissedJobs]
  );
  const doneJobs = useMemo(
    () => jobs.filter(j => j.status === 'done' && !dismissedJobs.has(j.id)),
    [jobs, dismissedJobs]
  );
  const errorJobs = useMemo(
    () => jobs.filter(j => j.status === 'error' && !dismissedJobs.has(j.id)),
    [jobs, dismissedJobs]
  );

  const visibleJobs = useMemo(() => {
    return [...activeJobs, ...doneJobs.slice(0, 1), ...errorJobs.slice(0, 1)];
  }, [activeJobs, doneJobs, errorJobs]);
  const [songs, setSongs] = useState<forge.Song[]>([]);
  const [spaces, setSpaces] = useState<forge.Workspace[]>([]);
  const [workspace, setWorkspace] = usePlace('suno.workspace', '', text);
  const [newSpace, setNewSpace] = useState('');
  const [picked, setPicked] = useState<forge.Song | null>(null);
  const [doomed, setDoomed] = useState<forge.Song | null>(null);
  const [composeFrom, setComposeFrom] = useState<forge.Song | null>(null);
  const [exporting, setExporting] = useState('');
  const [songQuery, setSongQuery] = useState('');
  const [polishing, setPolishing] = useState(false);
  const [mode, setMode] = usePlace<Mode>('suno.mode', 'create', oneOf('create', 'remix', 'mix', 'compose', 'stems'));
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('vesper:comfyui-music-mode', { detail: mode }));
  }, [mode]);
  const [out, setOut] = usePlace('suno.out', 'flac', text);
  const [quality, setQuality] = usePlace('suno.quality', '', text);
  const [openDials, setOpenDials] = usePlace('suno.open_dials', false, v => typeof v === 'boolean');
  const [temperature, setTemperature] = usePlace('suno.temperature', DIALS.temperature, within(0, 5));
  const [topP, setTopP] = usePlace('suno.top_p', DIALS.top_p, within(0.01, 1));
  const [style, setStyle] = usePlace('suno.style', '', text);
  const [arrangementGenre, setArrangementGenre] = useState('all');
  const [arrangementType, setArrangementType] = useState('all');
  const [undoWords, setUndoWords] = useState<string | null>(null);
  const [voice, setVoice] = usePlace('suno.voice', 'instrumental', text);
  const [structure, setStructure] = usePlace('suno.structure', 'instrumental', text);
  const [words, setWords] = usePlace('suno.words', '', text);
  useEffect(() => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ domain: string; workflow: string; text: string }>).detail;
      if (detail?.domain !== 'music') return;
      if (detail.workflow === 'lyrics') setWords(detail.text);
      else setStyle(detail.text);
      if (detail.workflow === 'a2a') setMode('remix');
      else setMode('create');
    };
    window.addEventListener('vesper:prompt-apply', receive);
    return () => window.removeEventListener('vesper:prompt-apply', receive);
  }, []);
  const arrangementInitialWords = useRef(words);
  const [lyricsEditorOpen, setLyricsEditorOpen] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const [theme, setTheme] = usePlace('suno.theme', '', text);
  const [writing, setWriting] = useState(false);
  const [seconds, setSeconds] = usePlace('suno.seconds', 120, within(10, 900));
  // A library track keeps its meaning across a restart; a file handed to the
  // engine does not, because the name is only the engine's own.
  const [source, setSource] = usePlace<TrackSource | null>(
    'suno.source',
    null,
    v => v === null || (!!v && typeof (v as TrackSource).name === 'string' && (typeof (v as TrackSource).track === 'string' || typeof (v as TrackSource).source === 'string'))
  );
  const [stemsSource, setStemsSource] = useState<TrackSource | null>(null);
  const [audio, setAudio] = usePlace('suno.audio_influence', 100, within(0, 100));
  const [influence, setInfluence] = usePlace('suno.style_influence', 0, within(0, 100));
  const [bpm, setBpm] = usePlace('suno.bpm', 0, within(0, 300));
  const [choir, setChoir] = usePlace('suno.choir', 'plain', text);
  const [exclude, setExclude] = usePlace('suno.exclude', '', text);
  const [openAdvanced, setOpenAdvanced] = usePlace('suno.open_advanced', false, v => typeof v === 'boolean');
  const settingsScrollRef = useRef<HTMLDivElement>(null);
  // El scroll de un modo no debe dejar el siguiente abierto al pie.
  useEffect(() => {
    if (settingsScrollRef.current) settingsScrollRef.current.scrollTop = 0;
  }, [mode]);
  const voiceScrollRef = useRef<HTMLDivElement>(null);
  const stylePresetScrollRef = useRef<HTMLDivElement>(null);
  const instrumentalCueScrollRef = useRef<HTMLElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);

  // Determine the size of Music's actual library panel, not the browser
  // viewport: a side-by-side browser pane may be only 590px wide.
  const libraryRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(true);
  useEffect(() => {
    const panel = libraryRef.current;
    if (!panel) return;
    const update = () => setNarrow(panel.clientWidth < 760);
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    update();
    return () => observer.disconnect();
  }, []);

  type WsViewMode = 'classic' | 'slider';
  const [wsView, setWsView] = useState<WsViewMode>(() => {
    return (localStorage.getItem('vesper-comfyui-music-ws-view') as WsViewMode) || 'classic';
  });

  const changeWsView = (mode: WsViewMode) => {
    setWsView(mode);
    localStorage.setItem('vesper-comfyui-music-ws-view', mode);
  };

  const sliderRef = useRef<HTMLDivElement>(null);
  const scrollSlider = (direction: 'left' | 'right') => {
    if (sliderRef.current) {
      sliderRef.current.scrollBy({ left: direction === 'left' ? -160 : 160, behavior: 'smooth' });
    }
  };

  const namedSpaces = useMemo(() => spaces.filter(w => Boolean(w.name)), [spaces]);

  const refresh = () => {
    forge.jobs().then(setJobs, () => {});
    forge.songs(workspace).then(setSongs, () => {});
    forge.workspaces().then(setSpaces, () => {});
  };

  useEffect(() => {
    forge.engines().then(setEngines, () => setEngines(null));
  }, []);

  useEffect(() => {
    setPicked(null);
    refresh();
  }, [workspace]);

  useEffect(() => {
    if (!navTarget) return;
    if (navTarget.workspace !== undefined) {
      setWorkspace(navTarget.workspace);
    }
    if (navTarget.path) {
      onPlay(navTarget.path);
    }
  }, [navTarget, onPlay]);


  // Only while something is cooking: an idle panel asks the backend nothing.
  const working = forge.busy(jobs);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [working, workspace]);

  const touched = temperature !== DIALS.temperature || topP !== DIALS.top_p || influence > 0;
  const recipe = forge.RECIPES.find(r => r.audio === audio && r.style_influence === influence && r.temperature === temperature && (!r.voice || r.voice === voice))?.id ?? '';
  const sung = voice !== 'instrumental';
  const instrumental = !sung;
  /// A singing voice needs words, and section tags are not words: a skeleton of
  /// `[verse]` lines with nothing under them is exactly how an instrumental is
  /// asked for, so it must not count as having lyrics. Without this the panel
  /// would unblock on a seeded skeleton and the engine would come back
  /// instrumental with no explanation.
  const sings = (text: string) => text.split('\n').some(line => line.trim() && !/^\[.*\]$/.test(line.trim()));
  const wordless = sung && !sings(words);
  const skeleton = forge.STRUCTURES.find(s => s.id === structure)?.lyrics ?? forge.INSTRUMENTAL;
  const lyrics = sung ? words : (words.trim() || skeleton);
  const prompt = forge.compose(style, voice, choir, exclude);

  const shown = useMemo(() => {
    const needle = songQuery.trim().toLowerCase();
    if (!needle) return songs;
    return songs.filter(sg => `${sg.recipe.title ?? ''} ${sg.name} ${sg.recipe.style ?? ''}`.toLowerCase().includes(needle));
  }, [songQuery, songs]);

  const toEnglish = () => {
    setPolishing(true);
    setError(null);
    forge.polishStyle(style).then(
      ({ style: better }) => setStyle(better),
      err => setError(err),
    ).finally(() => setPolishing(false));
  };

  const askForWords = () => {
    setWriting(true);
    setError(null);
    forge.writeLyrics({ theme, style: prompt }).then(
      ({ lyrics: written }) => setWords(written),
      err => setError(err),
    ).finally(() => setWriting(false));
  };

  const addWorkspace = () => {
    const raw = newSpace.trim().replace(/^[\/\\]+|[\/\\]+$/g, '').trim();
    if (!raw) return;
    forge.createWorkspace(raw)
      .then(ws => {
        setWorkspace(ws.name);
        setNewSpace('');
        forge.workspaces().then(setSpaces, () => {});
      })
      .catch(err => {
        setError(err);
      });
  };

  const started = (job: forge.Job) => setJobs(list => [job, ...list]);
  const failed = (err: unknown) => setError(err);
  /// Only a dial the person moved is sent: an untouched one leaves the engine
  /// deciding instead of being handed back its own default.
  const dials = (): forge.Dials => ({
    ...(temperature === DIALS.temperature ? {} : { temperature }),
    ...(topP === DIALS.top_p ? {} : { top_p: topP }),
    ...(influence > 0 ? { style_influence: influence } : {}),
    ...(out === 'flac' ? {} : { out, ...(quality ? { quality } : {}) }),
  });

  /// A merged score, rendered. The mix itself cost nothing; this is the only
  /// part of mix mode that touches the card.
  /// A saved prompt, put back exactly as it was: the style line is pulled
  /// apart into the three axes that built it, so nothing is composed twice.
  const reuse = (song: forge.Song, fresh: boolean) => {
    const parts = forge.decompose(song.recipe.style ?? '');
    setStyle(parts.style);
    setVoice(parts.voice);
    setChoir(parts.choir);
    setExclude(parts.exclude);
    setWords((song.recipe.lyrics ?? '').split(' / ').join('\n'));
    const secs = Number(song.recipe.seconds);
    if (secs > 0) setSeconds(secs);
    setMode('create');
    setSource(null);
    if (!fresh) return;
    // A variation is the same recipe with a seed it has never had.
    setError(null);
    forge.generate({
      style: song.recipe.style ?? '', lyrics: (song.recipe.lyrics ?? '').split(' / ').join('\n'),
      abc: song.score, instrumental: parts.voice === 'instrumental', title: song.recipe.title || song.name, seconds: secs > 0 ? secs : undefined, workspace,
      ...(out === 'flac' ? {} : { out, ...(quality ? { quality } : {}) }),
    }).then(started, failed);
  };

  const trash = (song: forge.Song) => {
    forge.remove(song.path).then(() => {
      setDoomed(null);
      setPicked(now => (now?.path === song.path ? null : now));
      refresh();
    }, failed);
  };

  /// One part of a song, played again. The song's own recipe is what plays
  /// there unless the panel is holding a different style, so a repaint sounds
  /// like the song it is inside.
  const redo = (song: forge.Song, start: number, end: number) => {
    setError(null);
    forge.repaint({
      path: song.path, start, end,
      ...(style.trim() && style.trim() !== song.recipe.style ? { style: prompt } : {}),
      ...(influence > 0 ? { style_influence: influence } : {}),
      ...(temperature === DIALS.temperature ? {} : { temperature }),
    }).then(started, failed);
  };

  const saveAs = (song: forge.Song, id: string) => {
    setExporting(id);
    setError(null);
    forge.exportAs(song.path, id, picks.find(() => id === out) ? quality : undefined)
      .then(refresh, failed)
      .finally(() => setExporting(''));
  };

  const renderScore = (abc: string, title: string) => {
    setError(null);
    setSending(true);
    forge.generate({ style: prompt, lyrics, abc, instrumental, title, seconds, workspace, ...dials() })
      .then(started, failed)
      .finally(() => setSending(false));
  };

  const submit = (e: Event) => {
    e.preventDefault();
    setError(null);
    if (!style.trim()) {
      setError(t('suno.style_hint') || 'Escribe una descripción de estilo');
      return;
    }
    if (mode === 'remix' && !source) {
      setError(t('suno.drop_hint') || 'Selecciona o sube una pista fuente para remezclar');
      return;
    }
    if (mode !== 'remix' && wordless) {
      setError(t('suno.needs_words') || 'Para usar una voz cantada, escribe la letra o cambia a Instrumental');
      return;
    }
    if (mode === 'mix' || mode === 'compose' || mode === 'stems') return; // Those render from their own button, with the score they show.
    setSending(true);
    if (mode === 'remix') {
      forge.cover({
        ...source!, style: prompt, lyrics, instrumental, title: source!.name, workspace,
        audio_influence: audio,
        ...(bpm ? { bpm } : {}),
        ...(seconds !== 120 ? { seconds } : {}),
        ...dials(),
      })
        .then(started, failed)
        .finally(() => setSending(false));
    } else {
      forge.generate({ style: prompt, lyrics, instrumental, seconds, workspace, ...dials() })
        .then(started, failed)
        .finally(() => setSending(false));
    }
  };

  const offline = engines && !engines.reachable;
  const missing = engines?.engines.filter(e => e.required && !e.ready) ?? [];
  // Only what this machine can really write. A format offered and then refused
  // at the last step is worse than one that was never offered.
  const writable = engines?.formats?.filter(f => f.ready) ?? [];
  const picks = writable.find(f => f.id === out)?.quality ?? [];
  const ready = !!style.trim() && !offline && (mode === 'remix' || !wordless) && (mode !== 'remix' || !!source);
  // A score keeps its own title, so a composed piece is not named after the style.

  return (
    <AdaptiveWorkspace className="vesper-comfyui-music-panes" settingsLabel="Crear música" contentLabel="Biblioteca">
      <Stack as="form" gap={0} className="vesper-comfyui-music-form vesper-adaptive-sidebar" h="fill" onSubmit={submit}>
        {offline && <Alert tone="err" icon="warning">{t('suno.offline', { url: engines!.url })}</Alert>}
        {missing.map(e => (
          <Alert key={e.id} tone="warn" icon="warning">{t('suno.missing', { engine: e.label, what: e.missing.join(', ') })}</Alert>
        ))}

        {/* Una sola zona de desplazamiento de altura completa: Style primero
            y el resto de ajustes a continuación. El botón de generar es fijo. */}
        <Stack gap={3} grow scroll elRef={settingsScrollRef} className="vesper-comfyui-music-form-scroll vesper-edge-scroll">
        <Stack gap={2} className="vesper-comfyui-music-form-primary">
          <Section name={t('suno.mode')} hint={t('suno.mode_about')}>
            <ToggleGroup className="vesper-comfyui-music-mode" value={mode} onValueChange={(v: string | null) => v && setMode(v as Mode)}>
              <ToggleGroupItem value="create">{t('suno.mode_create')}</ToggleGroupItem>
              <ToggleGroupItem value="remix">{t('suno.mode_remix')}</ToggleGroupItem>
              <ToggleGroupItem value="mix">{t('suno.mode_mix')}</ToggleGroupItem>
              <ToggleGroupItem value="compose">{t('suno.mode_compose')}</ToggleGroupItem>
              <ToggleGroupItem value="stems">{t('suno.mode_stems')}</ToggleGroupItem>
            </ToggleGroup>
          </Section>

          {mode !== 'stems' && (
          <Section name={t('suno.style')} hint={t('suno.style_english')}
            right={<Button size="sm" disabled={!style.trim() || polishing} onClick={toEnglish}>{polishing ? <Spinner size={14} /> : t('suno.polish')}</Button>}>
            <PromptField
              editor={<Textarea value={style} rows={5} className="vesper-comfyui-music-style-input" placeholder={t('suno.style_hint')} aria-label={t('suno.style')}
                onInput={(e: any) => setStyle(e.currentTarget.value)} />}
              actions={<PromptVoiceTranslate value={style} onChange={setStyle} />} />
            <Stack gap={1}>
              <span class="vesper-comfyui-music-label">{t('suno.start_from_style')}</span>
              <Row gap={1} align="center" className="vesper-comfyui-music-ws-slider-wrap">
                <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" title={t('suno.scroll_left')}
                  onClick={() => stylePresetScrollRef.current?.scrollBy({ left: -160, behavior: 'smooth' })} />
                <div ref={stylePresetScrollRef} className="vesper-comfyui-music-ws-slider-track">
                  <Row gap={1} className="vesper-comfyui-music-presets">
                    {forge.STYLES.map(p => (
                      <Badge key={p.id} variant="outline" onClick={() => setStyle(p.style)} title={p.style}>
                        {t(`suno.preset_${p.id}`)}
                      </Badge>
                    ))}
                  </Row>
                </div>
                <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t('suno.scroll_right')}
                  onClick={() => stylePresetScrollRef.current?.scrollBy({ left: 160, behavior: 'smooth' })} />
              </Row>
            </Stack>
          </Section>
          )}
        </Stack>

          {mode === 'stems' && (
            <StemsPanel
              tracks={tracks}
              source={stemsSource}
              onSource={(s) => setStemsSource(s)}
              onClear={() => setStemsSource(null)}
              busy={sending}
              engines={engines}
              workspace={workspace} onSeparate={(body) => {
                setError(null);
                setSending(true);
                forge.stems(body).then(started, failed).finally(() => setSending(false));
              }}
            />
          )}
          {mode !== 'stems' && (<>
          {mode === 'mix' && <MixPanel tracks={tracks} bpm={bpm} seconds={seconds} busy={sending} onRender={renderScore} />}
          {mode === 'compose' && <Composer songs={songs} open={composeFrom} bpm={bpm} busy={sending} onRender={renderScore} />}

          {mode === 'remix' && (
            <Section name={t('suno.source')}>
              <TrackSourcePicker tracks={tracks} value={source}
                onSelect={setSource} onClear={() => setSource(null)}
                disabled={sending} />
            </Section>
          )}

          {mode === 'remix' && source && (
            <Section name={t('suno.recipe')} hint={t('suno.recipe_about')}>
              <Row gap={1} wrap className="vesper-comfyui-music-presets">
                {forge.RECIPES.map(r => (
                  <Badge key={r.id} variant={recipe === r.id ? 'green' : 'outline'} title={t(`suno.recipe_${r.id}_about`)}
                    onClick={() => { setAudio(r.audio); setInfluence(r.style_influence); setTemperature(r.temperature); if (r.voice) setVoice(r.voice); }}>
                    {t(`suno.recipe_${r.id}`)}
                  </Badge>
                ))}
              </Row>

              <Dial name={t('suno.audio_influence')} value={audio} base={100} min={0} max={100} step={5} unit="%" onChange={setAudio} />
              <TypographyMuted>{t(`suno.influence_${forge.influenceOf(audio)}`)}</TypographyMuted>
            </Section>
          )}

          <Section name={t('suno.lyrics_voice')} hint={mode === 'remix' ? t('suno.voice_remix_about') : t('suno.voice_about')}
            right={<Button size="sm" variant="outline" onClick={() => setLyricsEditorOpen(true)}>{t('suno.open_lyrics_editor')}</Button>}>
            <Row gap={1} align="center" className="vesper-comfyui-music-ws-slider-wrap">
              <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" title={t('suno.scroll_left')}
                onClick={() => voiceScrollRef.current?.scrollBy({ left: -140, behavior: 'smooth' })} />
              <div ref={voiceScrollRef} className="vesper-comfyui-music-ws-slider-track">
                <Row gap={1} className="vesper-comfyui-music-presets">
                  {forge.VOICES.map(v => (
                    <Badge key={v.id} variant={voice === v.id ? 'green' : 'outline'} onClick={() => setVoice(v.id)} title={v.add}>
                      {t(`suno.voice_${v.id}`)}
                    </Badge>
                  ))}
                </Row>
              </div>
              <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t('suno.scroll_right')}
                onClick={() => voiceScrollRef.current?.scrollBy({ left: 140, behavior: 'smooth' })} />
            </Row>

            {instrumental ? (
              <Stack gap={2}>
                <Row gap={1} align="center">
                  <span class="vesper-comfyui-music-label" title={t('suno.instrumental_cues_about')}>
                    {t('suno.instrumental_cues')}
                  </span>
                  <Spacer />
                  <Button size="sm" variant="ghost" onClick={() => setWords(forge.INSTRUMENTAL)}>
                    {t('suno.structure_instrumental')}
                  </Button>
                  {words.trim() ? (
                    <Button size="sm" variant="ghost" onClick={() => setWords('')}>
                      {t('suno.clear')}
                    </Button>
                  ) : null}
                </Row>
                <Row gap={1} align="center" className="vesper-comfyui-music-ws-slider-wrap">
                  <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" title={t('suno.scroll_left')}
                    onClick={() => instrumentalCueScrollRef.current?.scrollBy({ left: -140, behavior: 'smooth' })} />
                  <Row gap={1} scroll elRef={instrumentalCueScrollRef} className="vesper-comfyui-music-ws-slider-track vesper-comfyui-music-presets">
                    {['[intro]', '[verse]', '[chorus]', '[bridge]', '[guitar solo]', '[piano]', '[strings]', '[drums]', '[ambient]', '[outro]'].map(tag => (
                      <Badge key={tag} variant="outline"
                        onClick={() => setWords(w => (w.trim() ? `${w.trim()}\n${tag}` : tag))}
                        title={t('suno.add_tag', { tag })}>+{tag}</Badge>
                    ))}
                  </Row>
                  <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t('suno.scroll_right')}
                    onClick={() => instrumentalCueScrollRef.current?.scrollBy({ left: 140, behavior: 'smooth' })} />
                </Row>
                <Textarea
                  value={words}
                  rows={5}
                  className="vesper-comfyui-music-cues-input"
                  placeholder="[intro]\n[acoustic guitar]\n[piano solo]\n[strings build]\n[outro]"
                  aria-label={t('suno.instrumental_cues')}
                  onInput={(e: any) => setWords(e.currentTarget.value)}
                />
              </Stack>
            ) : (
              <Stack gap={2}>
                {voice === 'choir' && (
                  <Stack gap={1}>
                    <span class="vesper-comfyui-music-label" title={t('suno.choir_about')}>{t('suno.choir')}</span>
                    <Row gap={1} wrap className="vesper-comfyui-music-presets">
                      {forge.CHOIRS.map(c => (
                        <Badge key={c.id} variant={choir === c.id ? 'green' : 'outline'} title={c.add} onClick={() => setChoir(c.id)}>
                          {t(`suno.choir_${c.id}`)}
                        </Badge>
                      ))}
                    </Row>
                  </Stack>
                )}
                <Row gap={2}>
                  <Input value={theme} placeholder={t('suno.theme_hint')} aria-label={t('suno.theme')}
                    onInput={(e: any) => setTheme(e.currentTarget.value)} />
                  <Button onClick={askForWords} disabled={!theme.trim() || writing}>
                    {writing ? <Spinner size={14} /> : t('suno.write_lyrics')}
                  </Button>
                </Row>
                <PromptField
                  editor={<Textarea value={words} rows={7} className="vesper-comfyui-music-lyrics-input" placeholder={t('suno.lyrics_hint')} aria-label={t('suno.lyrics')}
                    onInput={(e: any) => setWords(e.currentTarget.value)} />}
                  actions={<PromptVoiceTranslate value={words} onChange={setWords} />} />
                {mode === 'remix' && source ? (
                  <Alert tone={wordless ? 'warn' : 'ok'} icon={wordless ? 'warning' : 'sparkles'}>
                    <Stack gap={1}>
                      <span>{wordless ? t('suno.turn_needs_words') : t('suno.turn_to_sung')}</span>
                      {wordless && (
                        <Row gap={2}>
                          <Button size="xs" variant="ghost" onClick={() => setVoice('instrumental')}>
                            ⚡ {t('suno.voice_instrumental')}
                          </Button>
                          <Button size="xs" variant="ghost" onClick={askForWords} disabled={writing}>
                            ✍️ {t('suno.write_lyrics')}
                          </Button>
                        </Row>
                      )}
                    </Stack>
                  </Alert>
                ) : wordless ? (
                  <Alert tone="warn" icon="warning">
                    <Stack gap={1}>
                      <span>{t('suno.needs_words')}</span>
                      <Row gap={2}>
                        <Button size="xs" variant="ghost" onClick={() => setVoice('instrumental')}>
                          ⚡ {t('suno.voice_instrumental')}
                        </Button>
                        <Button size="xs" variant="ghost" onClick={askForWords} disabled={writing}>
                          ✍️ {t('suno.write_lyrics')}
                        </Button>
                      </Row>
                    </Stack>
                  </Alert>
                ) : null}
              </Stack>
            )}
          </Section>

          <DialogContent open={lyricsEditorOpen} onOpenChange={setLyricsEditorOpen} className="vesper-comfyui-music-lyrics-editor">
            <DialogHeader><DialogTitle>{t('suno.lyrics_voice')}</DialogTitle></DialogHeader>
            <PromptField
              editor={<Textarea value={words} rows={16} className="vesper-comfyui-music-lyrics-dialog-input" placeholder={instrumental ? '[intro]\n[acoustic guitar]\n[piano solo]\n[strings build]\n[outro]' : t('suno.lyrics_hint')}
                aria-label={t('suno.lyrics_voice')} onInput={(e: any) => setWords(e.currentTarget.value)} />}
              actions={<PromptVoiceTranslate value={words} onChange={setWords} />} />
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowTemplates(v => !v)}>{showTemplates ? t('suno.hide') : t('suno.arrangement_templates')}</Button>
              <Button variant="ghost" disabled={undoWords === null} onClick={() => { if (undoWords !== null) { setWords(undoWords); setUndoWords(null); } }}>↶ {t('suno.arrangement_undo')}</Button>
              <Button variant="primary" onClick={() => setLyricsEditorOpen(false)}>{t('common.accept')}</Button>
            </DialogFooter>
            {showTemplates && (
              <Stack gap={2} className="vesper-comfyui-music-template-panel">
            <Stack gap={1}>
              <span class="vesper-comfyui-music-label">{t('suno.arrangement_genre')}</span>
              <ButtonGroup ariaLabel={t('suno.arrangement_genre')} className="vesper-comfyui-music-arrangement-strip">
                {ARRANGEMENT_GENRES.map(g => <Button key={g} size="sm" variant={arrangementGenre === g ? 'primary' : 'ghost'} active={arrangementGenre === g} onClick={() => setArrangementGenre(g)}>{t(`suno.arrangement_genre_${g}`)}</Button>)}
              </ButtonGroup>
            </Stack>
            <Stack gap={1}>
              <span class="vesper-comfyui-music-label">{t('suno.arrangement_type')}</span>
              <ButtonGroup ariaLabel={t('suno.arrangement_type')} className="vesper-comfyui-music-arrangement-strip">
                {ARRANGEMENT_TYPES.map(kind => <Button key={kind} size="sm" variant={arrangementType === kind ? 'primary' : 'ghost'} active={arrangementType === kind} onClick={() => setArrangementType(kind)}>{t(`suno.arrangement_type_${kind}`)}</Button>)}
              </ButtonGroup>
            </Stack>
            <Stack gap={1}>
              <span class="vesper-comfyui-music-label">{t('suno.arrangement_sections')}</span>
              <ButtonGroup ariaLabel={t('suno.arrangement_sections')} className="vesper-comfyui-music-arrangement-strip">
                {['[intro]', '[verse]', '[pre-chorus]', '[chorus]', '[bridge]', '[guitar solo]', '[breakdown]', '[outro]'].map(tag => <Button key={tag} size="sm" variant="ghost" onClick={() => setWords(w => w.trim() ? `${w.trim()}\n${tag}` : tag)}>{`+ ${tag}`}</Button>)}
              </ButtonGroup>
            </Stack>
            <Stack gap={2} className="vesper-comfyui-music-arrangement-results">
              <span class="vesper-comfyui-music-label">{t('suno.arrangement_templates')}</span>
              {ARRANGEMENT_TEMPLATES.filter(item => (arrangementGenre === 'all' || item.genre === 'all' || item.genre === arrangementGenre) && (arrangementType === 'all' || item.type === 'all' || item.type === arrangementType)).map(item => (
                <Stack key={item.id} gap={2} className="vesper-comfyui-music-arrangement-card">
                  <Row gap={2} align="center">
                    <Stack gap={0} grow>
                      <strong>{t(`suno.arrangement_template_${item.id}`)}</strong>
                      <TypographyMuted>{t(`suno.arrangement_genre_${item.genre}`)} · {t(`suno.arrangement_type_${item.type}`)}</TypographyMuted>
                    </Stack>
                    <Button size="sm" onClick={() => { setUndoWords(words); setWords(item.content.split(String.fromCharCode(92) + 'n').join(String.fromCharCode(10))); }}>{t('suno.arrangement_apply')}</Button>
                  </Row>
                  <pre class="vesper-comfyui-music-arrangement-preview">{item.content.split(String.fromCharCode(92) + 'n').join(String.fromCharCode(10))}</pre>
                </Stack>
              ))}
            </Stack>
            <Row gap={2} align="center">
              <Button size="sm" variant="ghost" disabled={undoWords === null} onClick={() => { if (undoWords !== null) { setWords(undoWords); setUndoWords(null); } }}>↶ {t('suno.arrangement_undo')}</Button>
              <Button size="sm" variant="ghost" onClick={() => { setUndoWords(words); setWords(arrangementInitialWords.current); }}>{t('suno.arrangement_reset')}</Button>
            </Row>

              </Stack>
            )}
          </DialogContent>

          <Section name={t('suno.advanced')} hint={t('suno.dials_about')}
            right={<Button size="sm" onClick={() => setOpenAdvanced(v => !v)}>{openAdvanced ? t('suno.hide') : t('suno.show')}</Button>}>
            {openAdvanced && (
              <Stack gap={3}>
                <Stack gap={1}>
                  <span class="vesper-comfyui-music-label" title={t('suno.exclude_about')}>{t('suno.exclude')}</span>
                  <Input value={exclude} placeholder={t('suno.exclude_hint')} aria-label={t('suno.exclude')}
                    onInput={(e: any) => setExclude(e.currentTarget.value)} />
                </Stack>

                <Row gap={3} w="fill">
                  <Stack gap={1} grow minW={0}>
                    <Row gap={2}><span class="vesper-comfyui-music-label" title={t('suno.style_influence_about')}>{t('suno.style_influence')}</span></Row>
                    <Row gap={2}>
                      <Stack gap={0} grow>
                        <Slider value={[influence]} min={0} max={100} step={5} label={t('suno.style_influence')}
                          format={(v: number) => `${Math.round(v)}%`} onValueChange={([v]: number[]) => setInfluence(v)} />
                      </Stack>
                      <span class={influence === 0 ? 'vesper-comfyui-music-dial-value is-default' : 'vesper-comfyui-music-dial-value'}>{influence}%</span>
                    </Row>
                  </Stack>
                  {mode !== 'create' && (
                    <Stack gap={1} grow minW={0}>
                      <Row gap={2}><span class="vesper-comfyui-music-label" title={t('suno.bpm_about')}>{t('suno.bpm')}</span></Row>
                      <Row gap={2}>
                        <Stack gap={0} grow>
                          <Slider value={[bpm]} min={0} max={200} step={1} label={t('suno.bpm')}
                            format={(v: number) => (v ? `${v} BPM` : t('suno.bpm_original'))} onValueChange={([v]: number[]) => setBpm(v < 40 ? 0 : v)} />
                        </Stack>
                        <span class={bpm ? 'vesper-comfyui-music-dial-value' : 'vesper-comfyui-music-dial-value is-default'}>{bpm ? `${bpm}` : t('suno.bpm_original')}</span>
                      </Row>
                    </Stack>
                  )}
                </Row>

                <Row gap={3} w="fill">
                  <Stack gap={1} grow minW={0}>
                    <Row gap={2}><span class="vesper-comfyui-music-label" title={sung ? t('suno.structure_seed') : t('suno.structure_about')}>{t('suno.structure')}</span></Row>
                    <Row gap={1} wrap className="vesper-comfyui-music-presets">
                      {forge.STRUCTURES.map(st => (
                        <Badge key={st.id} variant={structure === st.id ? 'green' : 'outline'} title={sung ? t('suno.structure_seed') : undefined}
                          onClick={() => { setStructure(st.id); if (sung) setWords(st.lyrics); }}>
                          {t(`suno.structure_${st.id}`)}
                        </Badge>
                      ))}
                    </Row>
                  </Stack>
                  {mode !== 'compose' && (
                    <Stack gap={1} grow minW={0}>
                      <Row gap={2}><span class="vesper-comfyui-music-label" title={mode === 'remix' ? t('suno.seconds_remix_about') : undefined}>{t('suno.seconds')}</span></Row>
                      <Row gap={2}>
                        <Stack gap={0} grow>
                          <Slider value={[seconds]} min={30} max={480} step={10} label={t('suno.seconds')}
                            format={forge.clock} onValueChange={([v]: number[]) => setSeconds(v)} />
                        </Stack>
                        <span class="vesper-comfyui-music-dial-value">{forge.clock(seconds)}</span>
                      </Row>
                    </Stack>
                  )}
                </Row>

                <Stack gap={2}>
                  <Row gap={2} align="center">
                    <span class="vesper-comfyui-music-label" title={t('suno.dials_about')}>{t('suno.dials')}</span>
                    <Spacer />
                    {touched ? (
                      <Button size="sm" onClick={() => { setTemperature(DIALS.temperature); setTopP(DIALS.top_p); }}>
                        {t('suno.dials_reset')}
                      </Button>
                    ) : null}
                    <Button size="sm" onClick={() => setOpenDials(v => !v)}>
                      {openDials ? t('suno.hide') : t('suno.show')}
                    </Button>
                  </Row>
                  {openDials ? (
                    <Stack gap={3}>
                      <Dial name={t('suno.weirdness')} value={temperature} base={DIALS.temperature} min={0} max={5} step={0.05} onChange={setTemperature} />
                      <Dial name={t('suno.variety')} value={topP} base={DIALS.top_p} min={0.01} max={1} step={0.01} onChange={setTopP} />
                    </Stack>
                  ) : (
                    <TypographyMuted>{touched ? `${t('suno.weirdness')} ${temperature.toFixed(2)} · ${t('suno.variety')} ${topP.toFixed(2)}` : t('suno.dials_default')}</TypographyMuted>
                  )}
                </Stack>

                <Stack gap={1}>
                  <span class="vesper-comfyui-music-label" title={t('suno.out_about')}>{t('suno.out')}</span>
                  <Row gap={1} wrap className="vesper-comfyui-music-presets">
                    {writable.map(f => (
                      <Badge key={f.id} variant={out === f.id ? 'green' : 'outline'} title={t(`suno.out_${f.id}_about`)}
                        onClick={() => { setOut(f.id); setQuality(''); }}>
                        {f.ext.toUpperCase()}{f.lossless ? ' ·' : ''}
                      </Badge>
                    ))}
                  </Row>
                  {picks.length > 0 && (
                    <Row gap={1} wrap className="vesper-comfyui-music-presets">
                      {picks.map(q => <Badge key={q} variant={(quality || picks[0]) === q ? 'green' : 'outline'} onClick={() => setQuality(q)}>{q}</Badge>)}
                    </Row>
                  )}
                </Stack>
              </Stack>
            )}
          </Section>

          <Section name={t('suno.save_to')}>
            <Row gap={1} wrap className="vesper-comfyui-music-presets">
              {spaces.map(w => (
                <Badge key={w.name} variant={workspace === w.name ? 'green' : 'outline'} onClick={() => setWorkspace(w.name)} title={t('suno.workspace_count', { count: w.songs })}>
                  {w.name || t('suno.workspace_root')} · {w.songs}
                </Badge>
              ))}
              {workspace && !spaces.some(w => w.name === workspace) && (
                <Badge key={workspace} variant="green" onClick={() => setWorkspace(workspace)}>
                  {workspace} · 0
                </Badge>
              )}
            </Row>
            <Row gap={2}>
              <Input
                value={newSpace}
                placeholder={t('suno.workspace_new')}
                aria-label={t('suno.workspace_new')}
                onInput={(e: any) => setNewSpace(e.currentTarget.value)}
                onKeyDown={(e: any) => { if (e.key === 'Enter') { e.preventDefault(); addWorkspace(); } }}
              />
              <Button disabled={!newSpace.trim()} onClick={addWorkspace}>{t('suno.pick')}</Button>
            </Row>
          </Section>
          </>)}
        </Stack>

        {error ? <Alert tone="err" icon="warning">{errorText(error)}</Alert> : null}

        <Stack gap={2} className="vesper-comfyui-music-actions">
          <Row gap={1} align="center" className="vesper-comfyui-music-actions-row">
            <Button iconOnly size="sm" variant="ghost" icon="chevronUp"
              title="Ir al principio de las opciones" aria-label="Ir al principio de las opciones"
              onClick={() => settingsScrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })} />
            {mode === 'mix' || mode === 'compose' || mode === 'stems' ? (
              <TypographyMuted className="vesper-comfyui-music-action-hint">{mode === 'mix' ? t('suno.mix_hint') : mode === 'compose' ? t('suno.compose_hint') : t('suno.stems_hint')}</TypographyMuted>
            ) : (
              <Button type="submit" variant="primary" className="vesper-comfyui-music-generate" disabled={!ready || sending}>
                {sending ? <Spinner size={14} /> : mode === 'remix' ? t('suno.remix') : t('suno.generate')}
              </Button>
            )}
            <Button iconOnly size="sm" variant="ghost" icon="chevronDown"
              title="Ir al final de las opciones" aria-label="Ir al final de las opciones"
              onClick={() => {
                const scroller = settingsScrollRef.current;
                if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
              }} />
          </Row>
        </Stack>
      </Stack>
      <div ref={libraryRef} class="vesper-comfyui-music-library vesper-adaptive-content">
      {(!narrow || !picked) && (
      <Stack gap={3} grow scroll h="fill">
        {visibleJobs.length > 0 && (
          <Stack gap={1} className="vesper-comfyui-music-queue">
            <Row gap={1} align="center">
              <TypographyMuted>
                {activeJobs.length > 0
                  ? t('suno.queue_working', { count: activeJobs.length })
                  : t('suno.queue_done')}
              </TypographyMuted>
              <Spacer />
              {activeJobs.length === 0 && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setDismissedJobs(prev => new Set([...prev, ...jobs.map(j => j.id)]))}
                >
                  {t('suno.queue_clear')}
                </Button>
              )}
            </Row>
            {visibleJobs.map(job => (
              <Row key={job.id} gap={2} className="vesper-comfyui-music-song">
                {job.status === 'running' || job.status === 'queued' ? <Spinner size={14} /> : null}
                {job.path ? <Button iconOnly icon="play" title={t('suno.play')} onClick={() => onPlay(job.path!, songs.map(song => song.path))} /> : null}
                <Stack gap={0} grow>
                  <span>{job.title}</span>
                  {job.error ? <TypographyMuted>{job.error}</TypographyMuted> : null}
                </Stack>
                <Badge variant={TONE[job.status]}>
                  {job.status === 'running' && job.stages > 1
                    ? t('suno.stage', { stage: job.stage, stages: job.stages })
                    : t(`suno.status_${job.status}`)}
                </Badge>
                {(job.status === 'done' || job.status === 'error') && (
                  <Button
                    iconOnly
                    size="xs"
                    variant="ghost"
                    icon="close"
                    title={t('common.dismiss')}
                    onClick={() => setDismissedJobs(prev => new Set([...prev, job.id]))}
                  />
                )}
              </Row>
            ))}
          </Stack>
        )}

        <Stack gap={2} grow>
          {/* Top bar: count, search, and view selector */}
          <Row gap={2} align="center" className="vesper-comfyui-music-library-toolbar">
            <TypographyMuted className="vesper-comfyui-music-song-count">{t('suno.songs', { count: songs.length })}</TypographyMuted>
            <Input type="search" value={songQuery} className="vesper-comfyui-music-library-search" placeholder={t('suno.search_song')} aria-label={t('suno.search_song')}
              onInput={(e: any) => setSongQuery(e.currentTarget.value)} />

            <ToggleGroup className="is-compact" value={wsView} onValueChange={(v: string | null) => v && changeWsView(v as WsViewMode)}>
              <ToggleGroupItem value="classic" icon="folder" title={t('suno.folder_view_classic')} />
              <ToggleGroupItem value="slider" icon="layers" title={t('suno.folder_view_slider')} />
            </ToggleGroup>
          </Row>

          {/* Classic view: inside a folder */}
          {wsView === 'classic' && workspace !== '' && (
            <Row gap={2} align="center" className="vesper-comfyui-music-folder-nav">
              <Button size="sm" variant="ghost" onClick={() => setWorkspace('')}>
                <Row gap={1} align="center">
                  <Icon name="arrowLeft" size={14} />
                  <span>{t('suno.all_folders')}</span>
                </Row>
              </Button>
              <TypographyMuted>/</TypographyMuted>
              <Row gap={1} align="center">
                <Icon name="folder" size={14} />
                <strong>{workspace}</strong>
                <TypographyMuted>({songs.length})</TypographyMuted>
              </Row>
            </Row>
          )}

          {/* Classic view: root folders */}
          {wsView === 'classic' && workspace === '' && (
            <>
              {namedSpaces.length > 0 && (
                <Stack gap={1} className="vesper-comfyui-music-folders-block">
                  <Row gap={1} align="center" className="vesper-comfyui-music-section-title">
                    <Icon name="folder" size={14} />
                    <TypographyMuted>{t('suno.folders_count', { count: namedSpaces.length })}</TypographyMuted>
                  </Row>
                  <Stack gap={1}>
                    {namedSpaces.map(w => (
                      <Item key={w.name} onClick={() => setWorkspace(w.name)}>
                        <ItemMedia icon="folder" />
                        <ItemContent>
                          <ItemTitle>{w.name}</ItemTitle>
                        </ItemContent>
                        <ItemActions>
                          <Badge variant="outline">{w.songs} {w.songs === 1 ? t('suno.track') : t('suno.tracks')}</Badge>
                          <Icon name="chevronRight" size={14} />
                        </ItemActions>
                      </Item>
                    ))}
                  </Stack>
                </Stack>
              )}

              <Row gap={1} align="center" className="vesper-comfyui-music-section-title">
                <Icon name="music" size={14} />
                <TypographyMuted>{t('suno.loose_tracks_count', { count: songs.length })}</TypographyMuted>
              </Row>
            </>
          )}

          {/* Slider view: horizontal strip */}
          {wsView === 'slider' && spaces.length > 0 && (
            <Row gap={1} align="center" className="vesper-comfyui-music-ws-slider-wrap">
              <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" title={t('suno.scroll_left')}
                onClick={() => scrollSlider('left')} />
              <div ref={sliderRef} className="vesper-comfyui-music-ws-slider-track">
                <Row gap={1} className="vesper-comfyui-music-presets">
                  {spaces.map(w => {
                    const isRoot = !w.name;
                    const isSelected = workspace === w.name;
                    return (
                      <Badge
                        key={w.name}
                        variant={isSelected ? 'green' : 'outline'}
                        onClick={() => setWorkspace(w.name)}
                        title={t('suno.workspace_count', { count: w.songs })}
                      >
                        {isRoot && <Icon name="home" size={13} />}
                        {isRoot ? t('suno.workspace_root') : w.name} · {w.songs}
                      </Badge>
                    );
                  })}
                </Row>
              </div>
              <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t('suno.scroll_right')}
                onClick={() => scrollSlider('right')} />
            </Row>
          )}

          {songs.length === 0 ? (
            <Empty>
              <EmptyHeader><EmptyMedia icon="sparkles" /><EmptyTitle>{t('suno.empty')}</EmptyTitle></EmptyHeader>
              <EmptyDescription>{t('suno.empty_about')}</EmptyDescription>
            </Empty>
          ) : (
            <div role="listbox" aria-label={t('suno.songs', { count: songs.length })}>
              {shown.map((song, n) => (
                <Row key={song.path} gap={2} role="option" tabIndex={0} aria-selected={picked?.path === song.path}
                  className={picked?.path === song.path ? 'vesper-comfyui-music-song is-picked' : 'vesper-comfyui-music-song'}
                  title={song.recipe.seed ? t('suno.seed_is', { seed: song.recipe.seed }) : undefined}
                  onClick={() => setPicked(song)}
                  onKeyDown={(e: KeyboardEvent) => {
                    // A list a mouse can walk, a keyboard must be able to walk too.
                    if (e.key === 'Enter' || e.key === ' ') { setPicked(song); e.preventDefault(); }
                    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                      const next = n + (e.key === 'ArrowDown' ? 1 : -1);
                      const rows = (e.currentTarget as HTMLElement).parentElement?.children;
                      (rows?.[next] as HTMLElement | undefined)?.focus();
                      e.preventDefault();
                    }
                  }}>
                  <Button iconOnly icon="play" title={t('suno.play')} onClick={() => onPlay(song.path, shown.map(item => item.path))} />
                  <Stack gap={0} grow>
                    <span class="vesper-comfyui-music-part">{song.recipe.title || song.name}</span>
                    <TypographyMuted className="vesper-comfyui-music-recipe">{song.recipe.style || ''}</TypographyMuted>
                  </Stack>
                  <Spacer />
                  {(song.formats ?? []).length > 1 ? <Badge variant="outline" title={(song.formats ?? []).join(', ').toUpperCase()}>{song.formats.length}×</Badge> : null}
                  {/* Always the slot, even when a song is too old to know its
                      own length: a column that appears and disappears makes the
                      one beside it jump. */}
                  <span class="vesper-comfyui-music-meta is-long">{song.recipe.seconds ? forge.clock(Number(song.recipe.seconds)) : ''}</span>
                  <span class="vesper-comfyui-music-meta is-when">{forge.when(song.modified_ms)}</span>
                </Row>
              ))}
            </div>
          )}
        </Stack>
      </Stack>
      )}

      {picked && (
      <Stack gap={2} className={narrow ? 'vesper-comfyui-music-detail is-only' : 'vesper-comfyui-music-detail'} grow={narrow} scroll h="fill">
        {picked ? (
          <>
            {narrow && <Button size="sm" onClick={() => setPicked(null)}>{t('suno.back_to_songs')}</Button>}
            <span class="vesper-comfyui-music-part">{picked.recipe.title || picked.name}</span>
            {/* Everything a finished song can become. Only the last one spends
                the card: reusing, exporting and opening are all free. */}
            <Row gap={1} wrap>
              <Button iconOnly icon="play" title={t('suno.play')} onClick={() => onPlay(picked.path, songs.map(song => song.path))} />
              <Button size="sm" title={t('suno.reuse_about')} onClick={() => reuse(picked, false)}>{t('suno.reuse')}</Button>
              <Button size="sm" title={t('suno.variation_about')} onClick={() => reuse(picked, true)}>{t('suno.variation')}</Button>
            </Row>
            <Row gap={1} wrap>
              <Button size="sm" onClick={() => { setMode('remix'); setSource({ track: picked.path, name: picked.recipe.title || picked.name }); }}>
                {t('suno.remix_this')}
              </Button>
              <Button size="sm" onClick={() => { setComposeFrom(picked); setMode('compose'); }}>{t('suno.open_in_composer')}</Button>
              <Button size="sm" onClick={() => { setStemsSource({ track: picked.path, name: picked.recipe.title || picked.name }); setMode('stems'); }}>{t('suno.separate_stems')}</Button>
            </Row>
            <Stack gap={1}>
              <span class="vesper-comfyui-music-label" title={t('suno.save_as_about')}>{t('suno.save_as')}</span>
              <Row gap={1} wrap className="vesper-comfyui-music-presets">
                {writable.filter(f => !(picked.formats ?? []).includes(f.ext)).map(f => (
                  <Badge key={f.id} variant="outline" onClick={() => saveAs(picked, f.id)}>
                    {exporting === f.id ? <Spinner size={12} /> : f.ext.toUpperCase()}
                  </Badge>
                ))}
              </Row>
            </Stack>
            <Row gap={1} wrap>
              {(picked.formats ?? []).map(f => (
                <Badge key={f} variant={f === 'flac' || f === 'wav' ? 'green' : 'outline'} title={t('suno.have_format')}>{f.toUpperCase()}</Badge>
              ))}
              {picked.recipe.engine ? <Badge variant="outline">{picked.recipe.engine}</Badge> : null}
              {picked.recipe.seed ? <Badge variant="outline" title={t('suno.seed')}>{picked.recipe.seed}</Badge> : null}
              {picked.workspace ? <Badge variant="outline">{picked.workspace}</Badge> : null}
            </Row>
            {picked.recipe.style ? (
              <Stack gap={1}>
                <TypographyMuted>{t('suno.style')}</TypographyMuted>
                <TypographyMuted className="vesper-comfyui-music-style">{picked.recipe.style}</TypographyMuted>
              </Stack>
            ) : null}
            <Stack gap={1}>
              <span class="vesper-comfyui-music-label" title={t('suno.wave_about')}>{t('suno.wave')}</span>
              <Waveform song={picked} busy={sending} onRepaint={(a, b) => redo(picked, a, b)} />
            </Stack>
            {picked.score ? (
              <Stack gap={1}>
                <TypographyMuted>{t('suno.detail_score')}</TypographyMuted>
                <div class="vesper-comfyui-music-score">{picked.score}</div>
              </Stack>
            ) : null}
            <Button size="sm" variant="destructive" onClick={() => setDoomed(picked)}>{t('suno.delete')}</Button>
          </>
        ) : (
          <Empty>
            <EmptyHeader><EmptyMedia icon="sparkles" /><EmptyTitle>{t('suno.detail_none')}</EmptyTitle></EmptyHeader>
            <EmptyDescription>{t('suno.detail_none_about')}</EmptyDescription>
          </Empty>
        )}
      </Stack>
      )}

      {doomed && (
        <AlertDialog open onOpenChange={() => setDoomed(null)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('suno.delete_title', { name: doomed.recipe.title || doomed.name })}</AlertDialogTitle>
              <AlertDialogDescription>{t('suno.delete_about')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setDoomed(null)}>{t('suno.cancel')}</AlertDialogCancel>
              <AlertDialogAction danger onClick={() => trash(doomed)}>{t('suno.delete')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
      </div>
    </AdaptiveWorkspace>
  );
}
