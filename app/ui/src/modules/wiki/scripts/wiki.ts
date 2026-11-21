// The wiki's files (/api/wiki/*): the tree, the open file with a debounced
// save that names the version it was edited from, and what to do when the
// file changed underneath (Pi, another device): a conflict, never an overwrite.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError } from '../../../api';
import { onEvent } from '../../../events';

export interface Entry { path: string; name: string; dir: boolean; modified?: number; children?: Entry[] }
export interface Conflict { modified: number | null; text: string | null }

const SAVE_MS = 800;

export function useWiki() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [root, setRoot] = useState('');
  const [error, setError] = useState<string | null>(null);
  const failed = (e: any) => setError(e.code ?? String(e));
  const reload = () => api<{ root: string; entries: Entry[] }>('/wiki/tree').then(d => { setRoot(d.root); setEntries(d.entries); }, failed);
  useEffect(() => {
    reload();
    return onEvent(event => { if (event.type === 'wiki_changed' || event.type === 'open') reload(); });
  }, []);
  return {
    entries, root, error, reload, setError,
    makeDir: (path: string) => api('/wiki/dir', { path }).then(reload, failed),
    move: (from: string, to: string) => api('/wiki/move', { from, to }).then(reload),
    remove: (path: string) => api(`/wiki/file?path=${encodeURIComponent(path)}`, undefined, 'DELETE').then(reload),
    create: (path: string, text: string) => api('/wiki/file', { path, text }, 'PUT').then(reload),
  };
}

export function useWikiFile(path: string | null) {
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = useRef<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const pending = useRef<string | null>(null);

  const load = () => {
    if (!path) return;
    api<{ text: string; modified: number }>(`/wiki/file?path=${encodeURIComponent(path)}`).then(d => {
      base.current = d.modified; setText(d.text); setDirty(false); setLoaded(true); setConflict(null);
    }, e => setError(e.code));
  };
  useEffect(() => {
    setLoaded(false); setError(null); setConflict(null); load();
    // Changed elsewhere while untouched here: take the new text.
    const off = onEvent(event => { if (event.type === 'wiki_changed' && event.path === path && pending.current === null) load(); });
    return () => { off(); clearTimeout(timer.current); };
  }, [path]);

  const save = (value: string, force = false) => {
    pending.current = null;
    return api<{ modified: number }>('/wiki/file', { path, text: value, base: base.current, force }, 'PUT').then(d => {
      base.current = d.modified; setDirty(false); setConflict(null);
    }, (e: ApiError) => {
      if (e.code === 'wiki.changed') setConflict(JSON.parse(e.detail ?? '{}'));
      else setError(e.code);
    });
  };

  return {
    text, loaded, dirty, conflict, error,
    edit: (value: string) => {
      setText(value); setDirty(true); pending.current = value;
      clearTimeout(timer.current);
      if (!conflict) timer.current = setTimeout(() => save(value), SAVE_MS);
    },
    /** The conflict, settled: keep this device's text over theirs, or take theirs. */
    keepMine: () => save(text, true),
    takeTheirs: () => { pending.current = null; load(); },
  };
}
