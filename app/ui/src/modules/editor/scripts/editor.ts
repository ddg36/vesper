// The editor's files (/api/editor/*): folders loaded when opened, one file
// edited and saved with its base version (409 editor.changed = changed
// elsewhere), and runs of the saved file.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError } from '../../../api';

export interface Entry { name: string; path: string; dir: boolean; size: number }
export interface RunResult { ok: boolean; stdout: string; stderr: string; error: string | null; duration_ms: number }

export const RUNNABLE = /\.(sh|bash|py|js|mjs|ps1|rb)$/i;

export function useFolders() {
  const [root, setRoot] = useState('');
  const [dirs, setDirs] = useState<Record<string, Entry[]>>({});
  const load = (path = '') => api<{ root: string; entries: Entry[] }>(`/editor/dir?path=${encodeURIComponent(path)}`)
    .then(d => { setRoot(d.root); setDirs(all => ({ ...all, [path]: d.entries })); });
  useEffect(() => { load(''); }, []);
  return { root, dirs, load };
}

export function useFile(path: string | null) {
  const [text, setText] = useState('');
  const [saved, setSaved] = useState('');
  const [conflict, setConflict] = useState<{ text: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState<RunResult | 'running' | null>(null);
  const base = useRef<number | null>(null);
  const load = () => {
    if (!path) return;
    api<{ text: string; modified: number }>(`/editor/file?path=${encodeURIComponent(path)}`).then(d => {
      base.current = d.modified; setText(d.text); setSaved(d.text); setConflict(null); setError(null);
    }, e => setError(e.code));
  };
  useEffect(() => { setRun(null); load(); }, [path]);
  const save = (force = false) => api<{ modified: number }>('/editor/file', { path, text, base: base.current, force }, 'PUT').then(d => {
    base.current = d.modified; setSaved(text); setConflict(null);
  }, (e: ApiError) => (e.code === 'editor.changed' ? setConflict(JSON.parse(e.detail ?? '{}')) : setError(e.code)));
  return {
    text, setText, dirty: text !== saved, conflict, error, run,
    save: () => save(false),
    keepMine: () => save(true),
    takeTheirs: load,
    execute: async () => {
      if (text !== saved) await save(false);
      setRun('running');
      api<RunResult>('/editor/run', { path }).then(setRun, e => { setRun(null); setError(e.code); });
    },
  };
}
