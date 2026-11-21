import type { Entry } from './service';

export type SortField = 'name' | 'size' | 'modified' | 'type';
export type FileSelection = { root: string; paths: string[]; cut: boolean };
export const FILE_DRAG_TYPE = 'application/x-vesper-file-entries';

export const parentOf = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
export const basename = (path: string) => path.split('/').pop() || '';
export const fileType = (entry: Entry) => entry.kind === 'directory'
  ? 'directory' : entry.name.includes('.') ? entry.name.split('.').pop()!.toLowerCase() : '';

export function normalizePath(input: string): string | null {
  const path = input.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!path) return '';
  if (input.length > 4096 || path.includes('\0') || path.includes(':') ||
    path.split('/').some(piece => !piece || piece === '.' || piece === '..')) return null;
  return path;
}

export function displayedEntries(entries: Entry[], filter: string, hidden: boolean, field: SortField, ascending: boolean): Entry[] {
  const query = filter.toLocaleLowerCase();
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return entries.filter(entry => (hidden || !entry.name.startsWith('.')) &&
    entry.name.toLocaleLowerCase().includes(query))
    .sort((a, b) => {
      if (a.kind === 'directory' && b.kind !== 'directory') return -1;
      if (b.kind === 'directory' && a.kind !== 'directory') return 1;
      const cmp = field === 'size' ? a.size - b.size :
        field === 'modified' ? (a.modified || 0) - (b.modified || 0) :
        field === 'type' ? collator.compare(fileType(a), fileType(b)) : collator.compare(a.name, b.name);
      return (ascending ? 1 : -1) * (cmp || collator.compare(a.name, b.name));
    });
}

export function safeTarget(source: FileSelection, root: string, destination: string): boolean {
  if (!source.paths.length || !root) return false;
  return source.paths.every(path => path &&
    (source.root !== root || (path !== destination && !destination.startsWith(path + '/'))));
}

export function selectionFromClick(paths: string[], clicked: string, anchor: string | null,
  order: string[], multi: boolean, range: boolean): string[] {
  if (range && anchor) {
    const start = order.indexOf(anchor), end = order.indexOf(clicked);
    if (start >= 0 && end >= 0) {
      const picked = order.slice(Math.min(start, end), Math.max(start, end) + 1);
      return [...new Set(multi ? [...paths, ...picked] : picked)];
    }
  }
  if (multi) return paths.includes(clicked) ? paths.filter(path => path !== clicked) : [...paths, clicked];
  return [clicked];
}
