// The person's music state, kept by vesper (it follows them to every
// device): favorites, where each track was left, and preferences (view,
// sort, shuffle, repeat, volume, the rack). Saved a moment after a change.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../../api';
import { PRESETS, type Rack } from './engine';
import type { Repeat } from './queue';
import type { Sort } from './library';

export interface Prefs { view: string; sort: Sort; shuffle: boolean; repeat: Repeat; volume: number; muted: boolean; preset: string; rack: Rack; mode: 'list' | 'grid' }
export interface MusicState { favorites: string[]; positions: Record<string, number>; prefs: Prefs }

export const DEFAULT_PREFS: Prefs = { view: 'library', sort: 'path', shuffle: false, repeat: 'off', volume: 0.8, muted: false, preset: 'balanced', rack: PRESETS.balanced, mode: 'list' };
const SAVE_MS = 800;

export function useMusicState() {
  const [state, setState] = useState<MusicState>({ favorites: [], positions: {}, prefs: DEFAULT_PREFS });
  const pending = useRef<Record<string, unknown>>({});
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    api<Partial<MusicState> | null>('/music/state').then((s = {}) => s && setState({
      favorites: s.favorites ?? [], positions: s.positions ?? {}, prefs: { ...DEFAULT_PREFS, ...(s.prefs ?? {}) },
    }), () => {});
  }, []);
  const save = (patch: Record<string, unknown>) => {
    pending.current = { ...pending.current, ...patch };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { api('/music/state', pending.current, 'PUT').catch(() => {}); pending.current = {}; }, SAVE_MS);
  };
  return {
    ...state,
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
