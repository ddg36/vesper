// Home's data (/api/home): links, reminders, launchers, live on every device;
// and the one search over chats, Pi sessions, notes and the wiki.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';
import { onEvent } from '../../../events';

export interface HomeLink { id: string; title: string; url: string }
export interface Reminder { id: string; text: string; due_at: number | null; done: boolean }
export interface Launcher { id: string; name: string; description: string; command: string; args: string[]; cwd: string | null; url: string | null; running: boolean }
export interface Found {
  chats: { id: string; title: string }[];
  sessions: { file: string; cwd: string; snippet: string; role: string }[];
  notes: { note_id: string; note_title: string; snippet: string }[];
  wiki: { path: string; line: number; text: string }[];
}

export function useHome() {
  const [data, setData] = useState<{ links: HomeLink[]; reminders: Reminder[]; launchers: Launcher[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const failed = (e: any) => setError(e.code ?? String(e));
  const reload = () => api<typeof data>('/home').then(setData, failed);
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'home_changed' || e.type === 'open') reload(); }); }, []);
  const act = (p: Promise<unknown>) => p.then(reload, failed);
  return {
    data, error, setError,
    addLink: (title: string, url: string) => act(api('/home/links', { title, url })),
    removeLink: (id: string) => act(api(`/home/links/${id}`, undefined, 'DELETE')),
    addReminder: (text: string, due_at: number | null) => act(api('/home/reminders', { text, due_at })),
    setReminder: (id: string, patch: Partial<{ text: string; due_at: number | null; done: boolean }>) => act(api(`/home/reminders/${id}`, patch, 'PATCH')),
    removeReminder: (id: string) => act(api(`/home/reminders/${id}`, undefined, 'DELETE')),
    addLauncher: (body: object) => api('/home/launchers', body).then(reload),
    removeLauncher: (id: string) => act(api(`/home/launchers/${id}`, undefined, 'DELETE')),
    start: (id: string) => act(api(`/home/launchers/${id}/start`, {})),
    stop: (id: string) => act(api(`/home/launchers/${id}/stop`, {})),
    log: (id: string) => api<{ running: boolean; log: string }>(`/home/launchers/${id}/log`),
  };
}

export function useSearch(query: string) {
  const [found, setFound] = useState<Found | null>(null);
  useEffect(() => {
    if (query.trim().length < 2) return setFound(null);
    let live = true;
    const timer = setTimeout(() => api<Found>(`/home/search?q=${encodeURIComponent(query.trim())}`).then(f => live && setFound(f), () => live && setFound(null)), 250);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  return found;
}
