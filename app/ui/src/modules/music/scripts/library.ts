// Pure: the library's views — sort, favorites, groups by album / artist /
// genre, folders and a summary (no UI, testable in Node).

export interface Track {
  path: string; folder: string; name: string; title: string | null; artist: string | null; album: string | null;
  genre: string | null; track: number | null; year: number | null; seconds: number | null; picture: boolean;
}

export type Sort = 'path' | 'title' | 'artist' | 'album' | 'recent';
export type GroupBy = 'album' | 'artist' | 'genre';

export const label = (t: Track) => t.title || t.name.replace(/\.[^.]+$/, '');

const text = (v: string | null | undefined) => (v ?? '').toLocaleLowerCase();

export function sortTracks(list: Track[], by: Sort): Track[] {
  const key: Record<Sort, (t: Track) => string> = {
    path: t => t.path.toLowerCase(),
    title: t => text(label(t)),
    artist: t => `${text(t.artist) || '￿'}\u0000${text(t.album)}\u0000${String(t.track ?? 0).padStart(4, '0')}`,
    album: t => `${text(t.album) || '￿'}\u0000${String(t.track ?? 0).padStart(4, '0')}\u0000${t.path}`,
    recent: t => t.path,
  };
  return [...list].sort((a, b) => key[by](a).localeCompare(key[by](b)));
}

/** Groups by a tag; tracks whose tags are not read yet go under "pending". */
export function groups(list: Track[], by: GroupBy): { name: string; tracks: Track[] }[] {
  const map = new Map<string, Track[]>();
  for (const t of list) {
    const read = t.seconds !== null;
    const name = (t[by] ?? '').trim() || (read ? '' : '\u0000pending');
    if (!map.has(name)) map.set(name, []);
    map.get(name)!.push(t);
  }
  return [...map.entries()]
    .map(([name, tracks]) => ({ name, tracks: sortTracks(tracks, 'album') }))
    .sort((a, b) => (a.name.startsWith('\u0000') ? 1 : b.name.startsWith('\u0000') ? -1 : !a.name ? 1 : !b.name ? -1 : a.name.localeCompare(b.name)));
}

/** The folders right inside `folder` (with how many tracks each holds, all levels) and its own tracks. */
export function folderView(list: Track[], folder: string) {
  const prefix = folder ? `${folder}/` : '';
  const sub = new Map<string, number>();
  const here: Track[] = [];
  for (const t of list) {
    if (t.folder === folder) here.push(t);
    else if (!folder || t.folder.startsWith(prefix)) {
      const next = t.folder.slice(prefix.length).split('/')[0];
      if (next) sub.set(next, (sub.get(next) ?? 0) + 1);
    }
  }
  return {
    folders: [...sub.entries()].map(([name, count]) => ({ name, path: prefix + name, count })).sort((a, b) => a.name.localeCompare(b.name)),
    tracks: sortTracks(here, 'path'),
  };
}

export interface FlyoutItem { type: 'folder' | 'file'; id: string; name: string; icon?: string; meta?: string; children?: FlyoutItem[] }

/** The library as a folder tree for the flyout (the basic FlyoutMenu's items):
 *  folders first, by name, each with its own tree; then its tracks, by path. */
export function folderTree(list: Track[], meta: (t: Track) => string | undefined = () => undefined): FlyoutItem[] {
  interface Node { folders: Map<string, Node>; tracks: Track[] }
  const root: Node = { folders: new Map(), tracks: [] };
  for (const t of list) {
    let node = root;
    for (const part of t.folder ? t.folder.split('/') : []) {
      if (!node.folders.has(part)) node.folders.set(part, { folders: new Map(), tracks: [] });
      node = node.folders.get(part)!;
    }
    node.tracks.push(t);
  }
  const items = (node: Node, prefix: string): FlyoutItem[] => [
    ...[...node.folders.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([name, child]) => ({ type: 'folder' as const, id: `${prefix}${name}/`, name, children: items(child, `${prefix}${name}/`) })),
    ...sortTracks(node.tracks, 'path').map(t => ({ type: 'file' as const, id: t.path, name: label(t), icon: 'music', meta: meta(t) })),
  ];
  return items(root, '');
}

export function summary(list: Track[]) {
  const seconds = list.reduce((n, t) => n + (t.seconds ?? 0), 0);
  return { count: list.length, seconds, artists: new Set(list.map(t => t.artist).filter(Boolean)).size, albums: new Set(list.map(t => t.album).filter(Boolean)).size };
}

export const hours = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)} min`);
