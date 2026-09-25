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

export const clock = (s: number) => (Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');

/** A track matches when every word is in its title, artist, album or path. */
export function matches(track: { path: string; title: string | null; artist: string | null; album: string | null }, query: string) {
  const text = `${track.title ?? ''} ${track.artist ?? ''} ${track.album ?? ''} ${track.path}`.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every(w => text.includes(w));
}
