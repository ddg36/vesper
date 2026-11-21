// The person's music state, kept by vesper (it follows them to every
// device): favorites, where each track was left, and preferences (view,
// sort, shuffle, repeat, volume, the rack). Saved a moment after a change.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../../api';
import { PRESETS, type Rack, type StretchEngine } from './engine';
import type { Repeat } from './queue';
import type { Sort } from './library';

export interface Prefs { view: string; sort: Sort; shuffle: boolean; repeat: Repeat; folderOnly: boolean; volume: number; muted: boolean; speed: number; stretchEngine: StretchEngine; preset: string; rack: Rack; mode: 'list' | 'grid' }
export interface MusicState { favorites: string[]; positions: Record<string, number>; prefs: Prefs; last?: string | null }

export const DEFAULT_PREFS: Prefs = { view: 'library', sort: 'path', shuffle: false, repeat: 'off', folderOnly: false, volume: 0.8, muted: false, speed: 1, stretchEngine: 'soundtouch', preset: 'balanced', rack: PRESETS.balanced, mode: 'list' };
const SAVE_MS = 800;

/** Saved preferences over the defaults. "Repeat folder" was once a repeat
 *  mode; the folder is its own button now (repeat all + only this folder). */
function loadPrefs(saved: Partial<Prefs> | undefined): Prefs {
  const prefs = { ...DEFAULT_PREFS, ...(saved ?? {}) };
  const speed = typeof prefs.speed === 'number' && Number.isFinite(prefs.speed) ? Math.max(0.5, Math.min(2, prefs.speed)) : 1;
  const stretchEngine: StretchEngine = prefs.stretchEngine === 'signalsmith' ? 'signalsmith' : 'soundtouch';
  const normalized = { ...prefs, speed, stretchEngine };
  return (normalized.repeat as string) === 'folder' ? { ...normalized, repeat: 'all', folderOnly: true } : normalized;
}

export function useMusicState() {
  const [state, setState] = useState<MusicState>({ favorites: [], positions: {}, prefs: DEFAULT_PREFS });
  const [loaded, setLoaded] = useState(false);
  const pending = useRef<Record<string, unknown>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    api<Partial<MusicState> | null>('/music/state').then((s = {}) => {
      if (s) setState({ favorites: s.favorites ?? [], positions: s.positions ?? {}, prefs: loadPrefs(s.prefs), last: s.last ?? null });
      setLoaded(true);
    }, () => setLoaded(true));
  }, []);
  const save = (patch: Record<string, unknown>) => {
    pending.current = { ...pending.current, ...patch };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { api('/music/state', pending.current, 'PUT').catch(() => {}); pending.current = {}; }, SAVE_MS);
  };
  return {
    ...state,
    /** The saved state has come (or could not): what was playing is known. */
    loaded,
    /** The track playing now: a reload comes back to it. */
    setLast: (path: string | null) => setState(s => {
      if (s.last === path) return s;
      save({ last: path });
      return { ...s, last: path };
    }),
    setPrefs: (p: Partial<Prefs>) => setState(s => { const prefs = { ...s.prefs, ...p }; save({ prefs }); return { ...s, prefs }; }),
    toggleFavorite: (path: string) => setState(s => {
      const favorites = s.favorites.includes(path) ? s.favorites.filter(f => f !== path) : [...s.favorites, path];
      save({ favorites });
      return { ...s, favorites };
    }),
    /** Where a track was left (null = start over next time); a merge patch, per track. */
    setPosition: (path: string, seconds: number | null) => setState(s => {
      save({ positions: { ...(pending.current.positions as object ?? {}), [path]: seconds } });
      const positions = { ...s.positions };
      if (seconds === null) delete positions[path]; else positions[path] = seconds;
      return { ...s, positions };
    }),
  };
}
