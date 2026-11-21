// The forge's data: what /api/suno-integration answers, and the calls the
// panel makes. Heavy work stays in Rust; this only moves JSON.
import { api, upload } from '../../../../api';

export interface EngineStatus { id: string; label: string; ready: boolean; required: boolean; missing: string[] }
/// What this machine can really write a song as: the engine's own save nodes
/// for three of them, ffmpeg for the two it has no node for.
export interface AudioFormat { id: string; ext: string; ready: boolean; lossless: boolean; quality: string[] }
export interface Engines { url: string; reachable: boolean; engines: EngineStatus[]; formats: AudioFormat[] }
export type JobStatus = 'queued' | 'running' | 'done' | 'error';
export interface Job { id: string; title: string; status: JobStatus; error: string | null; path: string | null; stage: number; stages: number; started_ms: number }
/// A song is a stem, not a file: the same piece kept as flac and as mp3 is one
/// song in two formats, and `path` is the best of them — the lossless one when
/// it is there, because that is what a repaint or a splice needs.
export interface Song { name: string; path: string; workspace: string; formats: string[]; recipe: Record<string, string>; score: string; modified_ms: number }
export interface Workspace { name: string; songs: number; newest_ms: number }

/// The two knobs that change what a person hears, with the ranges the engine
/// node really declares. Sent only when moved off their defaults.
export interface Dials { temperature?: number; top_p?: number; style_influence?: number; out?: string; quality?: string }
export interface Request extends Dials { title?: string; style: string; lyrics?: string; abc?: string; seconds?: number; seed?: number; steps?: number; workspace?: string; instrumental?: boolean }
/// A remix: the melody comes from a track of the library (`track`) or from a
/// dropped file already handed over (`source`).
export interface CoverRequest extends Dials {
  track?: string; source?: string; title?: string; style: string; lyrics?: string; instrumental?: boolean;
  mode?: 'melody' | 'full'; seconds?: number; seed?: number; workspace?: string;
  /// 0-100. How much of the source survives — the engine really gets a
  /// different score at each level, it is not a word in the prompt.
  audio_influence?: number;
  /// A tempo the music is retimed to in the score, before anything is rendered.
  bpm?: number;
}

/// Stems: separate an existing track into vocals/drums/bass/other, etc.
export interface StemsRequest {
  track?: string;
  source?: string;
  engine?: string;
  stems: string[];
  shifts?: number;
  overlap?: number;
  segment?: number;
  device?: 'cuda' | 'cpu';
  out?: string;
  quality?: string;
  workspace?: string;
}

/// A score with the measurements the panel shows beside it. Every one of these
/// comes back from a text operation in Rust: no GPU is spent to get one.
export interface Sheet {
  abc: string; title: string; key: string; bpm: number | null; bars: number; seconds: number | null;
  sections: { tag: string; bar: number }[]; voices: { id: string; name: string }[];
  /// Only on a /roll answer: the notes to draw and the grid to draw them on.
  notes: { midi: number; at: number; len: number }[]; ticks: number; bar_ticks: number; beat_ticks: number;
}

/// A note in the Composer. `at` and `len` are ticks — quarters of the score's
/// own note unit — and `id` is the panel's own handle on it, never sent.
export interface RollNote { id: number; midi: number; at: number; len: number }
/// Whether two scores go together, answered before anything is rendered.
export interface Fit { score: number; key_distance: number; tempo_ratio: number; shared_sections: string[]; suggest: MergeMode }
export type Role = 'melody' | 'harmony' | 'rhythm' | 'bass';
export type MergeMode = 'counterpoint' | 'harmony' | 'medley';
export interface Part { abc: string; role: Role; title: string; audio?: number }

export const engines = () => api<Engines>('/comfyui/music/engines');
export const jobs = () => api<{ jobs: Job[] }>('/comfyui/music/jobs').then(r => r.jobs);
export const songs = (workspace = '') =>
  api<{ folder: string; songs: Song[] }>(`/comfyui/music/songs?workspace=${encodeURIComponent(workspace)}`).then(r => r.songs);
export const workspaces = () => api<{ workspaces: Workspace[] }>('/comfyui/music/workspaces').then(r => r.workspaces);
export const createWorkspace = (name: string) => api<Workspace>('/comfyui/music/workspaces', { name }, 'POST');
export const generate = (body: Request) => api<Job>('/comfyui/music/generate', body);
export const cover = (body: CoverRequest) => api<Job>('/comfyui/music/cover', body);
export const stems = (body: StemsRequest) => api<Job>('/comfyui/music/stems', body);
export const sendSource = (file: File) => upload<{ source: string }>(`/comfyui/music/source?name=${encodeURIComponent(file.name)}`, file);
export const polishStyle = (text: string) => api<{ style: string; model: string }>('/comfyui/music/style', { text });
export const writeLyrics = (body: { theme: string; style?: string; language?: string; sections?: number }) =>
  api<{ lyrics: string; model: string }>('/comfyui/music/lyrics', body);

export const busy = (list: Job[]) => list.some(j => j.status === 'queued' || j.status === 'running');

/// Audio to score. The only call here that touches the engine, and it is the
/// cheap half of a cover: no sampler, no decode.
export const readScore = (body: { track?: string; source?: string; mode?: 'melody' | 'full' }) =>
  api<Sheet>('/comfyui/music/score', body);
/// Two to four scores become one arrangement. Pure text in Rust: instant, and
/// the answer goes to `generate` as its `abc` once the person likes it.
export const mix = (body: { parts: Part[]; mode?: MergeMode; key?: string; seconds?: number; bars?: number; bpm?: number; pick?: number[] }) =>
  api<Sheet>('/comfyui/music/mix', body);
/// Notes to a score and back. Pure text in Rust, so the Composer redraws on
/// every change without an engine ever being involved.
export const roll = (body: { abc: string; notes?: { midi: number; at: number; len: number }[] }) =>
  api<Sheet>('/comfyui/music/roll', body);
/// Quarters of the score's note unit, as `score::TICKS` counts them.
export const TICKS = 4;

/// A song to vesper's trash, score and all. The same trash the Music tab uses.
/// The shape of a song and the sections its score marks, in seconds, plus
/// whether its latent is beside it — without that no part of it can be redone.
export interface Peaks { peaks: number[]; seconds: number; sections: { tag: string; at: number }[]; latent: boolean }
export const peaks = (path: string, count = 600) => api<Peaks>('/comfyui/music/songs/peaks', { path, count });
/// One range of a song, played again. Everything outside it comes back exactly.
export const repaint = (body: { path: string; start: number; end: number; feather?: number; style?: string; lyrics?: string; seed?: number; style_influence?: number; temperature?: number; top_p?: number }) =>
  api<Job>('/comfyui/music/repaint', body);

export const remove = (path: string) => api<{ trash: string }>('/comfyui/music/songs/delete', { path });
/// The same song written again in another format, beside itself. No render.
export const exportAs = (path: string, out: string, quality?: string) =>
  api<{ path: string }>('/comfyui/music/songs/export', { path, out, ...(quality ? { quality } : {}) });

export const fitting = (a: string, b: string) => api<Fit>('/comfyui/music/fit', { a, b });
export const morph = (a: string, b: string, at: number) => api<Sheet>('/comfyui/music/morph', { a, b, at });

/// The four parts of an arrangement, in the order they are built up.
export const ROLES: Role[] = ['melody', 'harmony', 'rhythm', 'bass'];
export const MERGES: MergeMode[] = ['counterpoint', 'harmony', 'medley'];

/// Every way to pick at least one of n parts, shortest first. Four parts give
/// the fifteen combinations: 4 single, 6 dual, 4 triple, 1 full. The same
/// arithmetic as `score::combinations` in Rust, here so the grid can be drawn
/// without asking the backend fifteen times.
export const combinations = (n: number): number[][] => {
  const out: number[][] = [];
  for (let mask = 1; mask < 1 << n; mask++) out.push([...Array(n).keys()].filter(i => (mask >> i) & 1));
  return out.sort((a, b) => a.length - b.length || a.join().localeCompare(b.join()));
};

/// Three axes that compose instead of six rigid presets: what it sounds like,
/// who sings it, and how it is built. Swapping only the voice is what turns a
/// song into an instrumental and back.
export const STYLES: { id: string; style: string }[] = [
  { id: 'cathedral', style: 'Slow sacred baroque score, 85 BPM, elegant harpsichord ostinato, pipe organ, deep resonant taiko drums, delicate harp, solemn French horns, distant church bells, enormous stone reverb' },
  { id: 'symphonic', style: 'Epic gothic symphonic action score, 138 BPM, driving galloping strings, heroic brass fanfares, pipe organ, thunderous timpani, church bells, fast and relentless, cinematic' },
  { id: 'metal', style: 'Symphonic power metal, 138 BPM, galloping distorted guitars, double kick drums, shredding lead guitar, orchestral strings, pipe organ, aggressive and heroic' },
  { id: 'synthwave', style: 'Dark gothic synthwave, 128 BPM, pulsing analog bass arpeggios, bright saw leads, gated reverb drums, shimmering pads, neon and nocturnal, tape saturation' },
  { id: 'lament', style: 'Slow melancholic lament, 85 BPM, intimate solo grand piano, warm string section, rubato phrasing, soft rain ambience, close and fragile' },
  { id: 'lofi', style: 'Dreamy lo-fi hip hop, 78 BPM, warm Rhodes chords, muted trumpet, dusty vinyl crackle, tape hiss, soft brushed drums, late night study atmosphere' },
  { id: 'flamenco', style: 'Nuevo flamenco, 112 BPM, nylon string spanish guitar with rasgueado, cajon, palmas handclaps, upright bass, passionate and theatrical, close natural room' },
  { id: 'noir', style: 'Noir jazz trio, 92 BPM, smoky slow swing, brushed drums, walking upright bass, grand piano, muted trumpet, soft club room reverb, late night and dangerous' },
  { id: 'doom', style: 'Slow cinematic doom, 90 BPM, detuned cellos, sub bass drones, heavy tribal drums, ominous low brass, metallic scrapes, vast and oppressive' },
  { id: 'folk', style: 'Acoustic folk, 104 BPM, fingerpicked steel string guitar, upright bass, mandolin, brushed snare, warm open air, storytelling pace' },
  { id: 'house', style: 'Melodic progressive house, 124 BPM, rolling sidechained bass, plucked synths, airy pads, crisp hats, long builds, wide club mix' },
  { id: 'orchestral', style: 'Sweeping orchestral adventure, 110 BPM, full string section, woodwinds, French horns, timpani, soaring and hopeful, wide concert hall' },
];

export const VOICES: { id: string; add: string }[] = [
  { id: 'instrumental', add: 'instrumental, no vocals' },
  { id: 'female', add: 'expressive female lead vocal, clear and intimate, close mic' },
  { id: 'male', add: 'expressive male lead vocal, warm and gritty, close mic' },
  { id: 'choir', add: 'a full choir carries the melody, layered harmonies, no lead vocal' },
  { id: 'duet', add: 'male and female duet trading lines, tight harmonies' },
];

/// Section tags with no words: the reliable way to ask for an instrumental.
export const INSTRUMENTAL = '[intro]\n[verse]\n[chorus]\n[bridge]\n[outro]';

export const STRUCTURES: { id: string; lyrics: string }[] = [
  { id: 'instrumental', lyrics: INSTRUMENTAL },
  { id: 'short', lyrics: '[intro]\n[verse]\n[chorus]\n[outro]' },
  { id: 'long', lyrics: '[intro]\n[verse]\n[chorus]\n[verse]\n[chorus]\n[bridge]\n[chorus]\n[outro]' },
];

/// Who exactly is singing, on top of whether anyone is. A gothic cathedral
/// piece and a gospel piece both want "a choir" and mean nothing alike, so the
/// character of the voice is its own axis instead of being buried in the style.
export const CHOIRS: { id: string; add: string }[] = [
  { id: 'plain', add: '' },
  { id: 'gregorian', add: 'gregorian chant, monophonic latin plainsong sung by monks, vast stone cathedral' },
  { id: 'cathedral', add: 'full cathedral choir singing in latin, soaring sopranos over deep basses, enormous stone reverb' },
  { id: 'boys', add: 'boys choir, pure high unbroken voices, candlelit chapel, close and reverent' },
  { id: 'opera', add: 'operatic delivery, dramatic vibrato, full theatrical projection, concert hall' },
  { id: 'whisper', add: 'close whispered vocals, breathy and intimate, almost spoken' },
  { id: 'gospel', add: 'gospel choir, call and response, handclaps, hammond organ, joyful and loud' },
  { id: 'harsh', add: 'harsh shrieked vocals, distant and drenched in reverb, raw and cold' },
];

/// The prompt the engine actually gets: what it sounds like, who sings it, how
/// they sing it, and what it must stay away from.
export const compose = (style: string, voice: string, choir = 'plain', exclude = '') => {
  const parts = [
    style.trim().replace(/[,\s]+$/, ''),
    VOICES.find(v => v.id === voice)?.add ?? '',
    voice === 'instrumental' ? '' : (CHOIRS.find(c => c.id === choir)?.add ?? ''),
    // The engine has no negative conditioning in this graph, so an exclusion
    // is said in the prompt, where it does reach the model.
    exclude.trim() ? `no ${exclude.trim().replace(/[,\s]+$/, '').split(/\s*,\s*/).join(', no ')}` : '',
  ];
  return parts.filter(Boolean).join(', ');
};

/// A saved prompt, pulled back apart into the three axes that built it. The
/// recipe keeps the line the engine was given, voice and all, so putting it
/// straight back in the style box would compose the voice into it twice. The
/// composition is ours, so it can be undone exactly.
export const decompose = (prompt: string): { style: string; voice: string; choir: string; exclude: string } => {
  let rest = prompt;
  const take = (phrase: string) => {
    if (!phrase) return false;
    const at = rest.toLowerCase().indexOf(phrase.toLowerCase());
    if (at < 0) return false;
    rest = `${rest.slice(0, at)}${rest.slice(at + phrase.length)}`.replace(/,\s*,/g, ',').replace(/^[,\s]+|[,\s]+$/g, '');
    return true;
  };
  const choir = CHOIRS.find(c => c.add && take(c.add))?.id ?? 'plain';
  const voice = VOICES.find(v => v.add && take(v.add))?.id ?? 'instrumental';
  // "no drums, no autotune" at the end is what the exclusions became.
  const excluded: string[] = [];
  for (const piece of rest.split(/\s*,\s*/)) {
    const bare = piece.trim().replace(/^no\s+/i, '');
    if (/^no\s+/i.test(piece.trim())) excluded.push(bare);
  }
  if (excluded.length) rest = rest.split(/\s*,\s*/).filter(p => !/^no\s+/i.test(p.trim())).join(', ');
  return { style: rest.trim(), voice, choir, exclude: excluded.join(', ') };
};

/// What a remix is for, as one press. Each of these is several controls at
/// once, which is the whole point: nobody wants to reason about five sliders
/// to ask for "the same song, played properly".
export interface Recipe { id: string; audio: number; style_influence: number; temperature: number; voice?: string }
export const RECIPES: Recipe[] = [
  { id: 'faithful', audio: 100, style_influence: 35, temperature: 0.9 },
  { id: 'instrumental', audio: 100, style_influence: 30, temperature: 0.9, voice: 'instrumental' },
  { id: 'loose', audio: 70, style_influence: 60, temperature: 1.1 },
  { id: 'experiment', audio: 35, style_influence: 85, temperature: 1.6 },
];

/// What the audio-influence slider really does at the value it is on. These
/// are the levels `score::shape` implements in Rust, named for a person.
export const influenceOf = (audio: number): string =>
  audio >= 100 ? 'exact' : audio >= 60 ? 'melody' : audio >= 25 ? 'chords' : audio >= 1 ? 'bones' : 'none';

/// When a song was made, as a person tells songs apart: the time today, the
/// weekday this week, the date before that. Six identical titles in a list are
/// only six identical titles until something says which is which.
export const when = (ms: number) => {
  const then = new Date(ms);
  const days = Math.floor((Date.now() - ms) / 86400000);
  if (days < 1) return then.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (days < 7) return then.toLocaleDateString([], { weekday: 'short' });
  return then.toLocaleDateString([], { day: 'numeric', month: 'short' });
};

/// Seconds as a person reads a track length.
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
