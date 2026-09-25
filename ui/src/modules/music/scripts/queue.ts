// Pure: what plays next (no UI, testable in Node).
export type Repeat = 'off' | 'all' | 'one' | 'folder';

/** The index after `at` in a list of `size`, or null when it ends. */
export function nextIndex(at: number, size: number, repeat: Repeat, shuffle: boolean, random = Math.random): number | null {
  if (size === 0) return null;
  if (repeat === 'one') return at;
  if (shuffle && size > 1) {
    const pick = Math.floor(random() * (size - 1));
    return pick >= at ? pick + 1 : pick;
  }
  if (at + 1 < size) return at + 1;
  return repeat === 'all' || repeat === 'folder' ? 0 : null;
}

export function previousIndex(at: number, size: number): number | null {
  return size === 0 ? null : at > 0 ? at - 1 : 0;
}

/** The indexes of `list` that take part: with repeat 'folder', only the current track's folder. */
function scope(list: { folder: string }[], at: number, repeat: Repeat): number[] {
  const all = list.map((_, i) => i);
  return repeat === 'folder' && list[at] ? all.filter(i => list[i].folder === list[at].folder) : all;
}

/** What plays after `at` in the queue (repeat 'folder' keeps to the current track's folder). */
export function nextInQueue(list: { folder: string }[], at: number, repeat: Repeat, shuffle: boolean, random = Math.random): number | null {
  const ids = scope(list, at, repeat);
  const next = nextIndex(Math.max(0, ids.indexOf(at)), ids.length, repeat, shuffle, random);
  return next === null ? null : ids[next];
}

export function previousInQueue(list: { folder: string }[], at: number, repeat: Repeat): number | null {
  const ids = scope(list, at, repeat);
  const prev = previousIndex(Math.max(0, ids.indexOf(at)), ids.length);
  return prev === null ? null : ids[prev];
}

export const clock = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');

/** A track matches when every word is in its title, artist, album or path. */
export function matches(track: { path: string; title: string | null; artist: string | null; album: string | null }, query: string) {
  const text = `${track.title ?? ''} ${track.artist ?? ''} ${track.album ?? ''} ${track.path}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(w => text.includes(w));
}
