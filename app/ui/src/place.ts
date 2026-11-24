// Where this surface is. Every app window, side panel or other surface
// remembers its own place (sessionStorage: one per window, kept across a
// reload, never shared with another window); a new one starts where the
// last one of its kind was on this device (localStorage). A surface names
// itself with `?surface=` (a side panel: `?surface=sidebar`), else it is
// the app. An unnamed frame (a UI Studio preview) remembers nothing: its
// address says where it is, and it must not move the page around it.
// Every read and write can fail (a private window, blocked storage): then
// the place is simply the default. A lane (Focus's multifocus: work, home, a
// project) is a place of its own: switching lanes reloads with the other
// lane's tabs, chats and files; the main lane keeps the keys it always had.
import { useState } from 'preact/hooks';

const named = new URLSearchParams(location.search).get('surface')?.replace(/[^a-z0-9-]/gi, '').slice(0, 32);
const framed = (() => { try { return window.self !== window.top; } catch { return true; } })();
export const surface = named || 'app';
const quiet = framed && !named;
const LANE_KEY = 'vesper.lane';
const LANES_KEY = 'vesper.lanes';
export const MAIN_LANE = 'main';
export const lane = (() => { try { return localStorage.getItem(LANE_KEY) || MAIN_LANE; } catch { return MAIN_LANE; } })();
const key = (name: string) => (lane === MAIN_LANE ? `vesper.place.${surface}.${name}` : `vesper.place.${surface}.@${lane}.${name}`);

/** The lanes on this device, the main one first. */
export function lanes(): string[] {
  try { return [MAIN_LANE, ...(JSON.parse(localStorage.getItem(LANES_KEY) ?? '[]') as string[]).filter(l => l && l !== MAIN_LANE)]; } catch { return [MAIN_LANE]; }
}
export function saveLanes(list: string[]) {
  try { localStorage.setItem(LANES_KEY, JSON.stringify(list.filter(l => l !== MAIN_LANE))); } catch { /* this visit only */ }
}
/** Into another lane: its own place comes back with the reload. */
export function switchLane(next: string) {
  if (next === lane) return;
  try { localStorage.setItem(LANE_KEY, next); } catch { return; }
  location.reload();
}
const stores = [() => sessionStorage, () => localStorage];

/** This surface's place `name`: its own, else the last one of its kind on
 *  this device, else `fallback`. `valid` refuses what a newer vesper no
 *  longer understands. */
export function recall<T>(name: string, fallback: T, valid: (v: unknown) => boolean = v => v !== undefined): T {
  if (quiet) return fallback;
  for (const store of stores) {
    try {
      const text = store().getItem(key(name));
      if (text === null) continue;
      const value = JSON.parse(text);
      if (valid(value)) return value as T;
    } catch { /* unreadable: the next store, or the default */ }
  }
  return fallback;
}

export function remember(name: string, value: unknown) {
  if (quiet) return;
  const text = JSON.stringify(value);
  for (const store of stores) try { store().setItem(key(name), text); } catch { /* not kept: the default next time */ }
}

/** Uncommitted edits belong to this window and lane, not other windows. */
export function recallSession<T>(name: string, fallback: T, valid: (v: unknown) => boolean = v => v !== undefined): T {
  if (quiet) return fallback;
  try {
    const raw = sessionStorage.getItem(key(name));
    if (raw !== null) {
      const value: unknown = JSON.parse(raw);
      if (valid(value)) return value as T;
    }
  } catch { /* unavailable storage */ }
  return fallback;
}

export function rememberSession(name: string, value: unknown) {
  if (quiet) return;
  try {
    if (value === null) sessionStorage.removeItem(key(name));
    else sessionStorage.setItem(key(name), JSON.stringify(value));
  } catch { /* this visit only */ }
}

/** `useState` that this surface remembers. */
export function usePlace<T>(name: string, fallback: T, valid?: (v: unknown) => boolean) {
  const [value, set] = useState<T>(() => recall(name, fallback, valid));
  const update = (next: T | ((prev: T) => T)) => set(prev => {
    const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
    remember(name, v);
    return v;
  });
  return [value, update] as const;
}
