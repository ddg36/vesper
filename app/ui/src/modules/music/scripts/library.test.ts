// Run: node --experimental-strip-types ui/src/modules/music/scripts/library.test.ts
import assert from 'node:assert/strict';
import { folderTree, folderView, groups, label, sortTracks, summary, type Track } from './library.ts';

const t = (path: string, tags: Partial<Track> = {}): Track => ({
  path, folder: path.split('/').slice(0, -1).join('/'), name: path.split('/').pop()!, title: null, artist: null, album: null,
  genre: null, track: null, year: null, seconds: 100, picture: false, ...tags,
});
const lib = [
  t('Queen/Opera/02 B.mp3', { title: 'Bohemian', artist: 'Queen', album: 'Opera', track: 2 }),
  t('Queen/Opera/01 A.mp3', { title: 'Death', artist: 'Queen', album: 'Opera', track: 1 }),
  t('Misc/x.mp3', { seconds: null }),
  t('loose.mp3', { artist: 'Zed' }),
];
assert.deepEqual(sortTracks(lib, 'album').slice(0, 2).map(label), ['Death', 'Bohemian'], 'an album in track order');
assert.deepEqual(groups(lib, 'artist').map(g => g.name), ['Queen', 'Zed', '\u0000pending']);
assert.deepEqual(groups(lib, 'genre').map(g => g.name), ['', '\u0000pending'], 'unknown (read, no tag) before pending');
const root = folderView(lib, '');
assert.deepEqual(root.folders.map(f => [f.name, f.count]), [['Misc', 1], ['Queen', 2]]);
assert.deepEqual(root.tracks.map(x => x.name), ['loose.mp3']);
assert.deepEqual(folderView(lib, 'Queen').folders.map(f => f.path), ['Queen/Opera']);
assert.deepEqual(summary(lib), { count: 4, seconds: 300, artists: 2, albums: 1 });
const tree = folderTree(lib, x => (x.seconds === null ? undefined : String(x.seconds)));
assert.deepEqual(tree.map(i => [i.type, i.name]), [['folder', 'Misc'], ['folder', 'Queen'], ['file', 'loose']], 'folders first, then tracks');
assert.deepEqual(tree[1].children![0].children!.map(i => i.id), ['Queen/Opera/01 A.mp3', 'Queen/Opera/02 B.mp3'], 'nested, tracks by path');
assert.deepEqual([tree[2].meta, tree[0].children![0].meta], ['100', undefined], 'meta per track');
console.log('library: ok');
