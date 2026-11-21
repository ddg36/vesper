// Productivity data (/api/productivity): tasks, captures, clips, live on every device.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';
import { onEvent } from '../../../events';

export type Status = 'open' | 'doing' | 'done';
export type Priority = 'low' | 'normal' | 'high';
export interface Task { id: string; capture_id: string | null; title: string; description: string; url: string | null; status: Status; priority: Priority; updated_at: number }
export interface Capture { id: string; kind: string; title: string; url: string | null; chars: number; created_at: number }
export interface Clip { id: string; content: string; tags: string[]; url: string | null; created_at: number }

export function useProductivity() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [captures, setCaptures] = useState<Capture[]>([]);
  const [clips, setClips] = useState<Clip[]>([]);
  const [error, setError] = useState<string | null>(null);
  const failed = (e: any) => setError(e.code ?? String(e));
  const reload = () => Promise.all([
    api<Task[]>('/productivity/tasks').then(setTasks),
    api<Capture[]>('/productivity/captures').then(setCaptures),
    api<Clip[]>('/productivity/clips').then(setClips),
  ]).catch(failed);
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'productivity_changed' || e.type === 'open') reload(); }); }, []);
  const act = (p: Promise<unknown>) => p.catch(failed);
  return {
    tasks, captures, clips, error, setError,
    addTask: (title: string, priority: Priority, description = '', url?: string, captureId?: string) => act(api('/productivity/tasks', { title, priority, description, url, capture_id: captureId })),
    setTask: (id: string, patch: Partial<Pick<Task, 'title' | 'description' | 'status' | 'priority'>>) => act(api(`/productivity/tasks/${id}`, patch, 'PATCH')),
    removeTask: (id: string) => act(api(`/productivity/tasks/${id}`, undefined, 'DELETE')),
    /** The local model on a task: `steps` saves them as tasks, `first` only says the first one. */
    coach: (id: string, kind: 'steps' | 'first') => api<{ steps: string[] }>(`/productivity/tasks/${id}/coach`, { kind }, 'POST'),
    /** The local model on the person's lists: parked ideas grouped by theme, or a kind report of the week's wins (Markdown, "" when too few). */
    groupIdeas: (lang: string) => api<{ text: string; count: number }>('/productivity/ideas/group', { lang }, 'POST'),
    weeklyReport: (lang: string) => api<{ text: string; count: number }>('/productivity/report', { lang }, 'POST'),
    readCapture: (id: string) => api<{ title: string; url: string | null; selection: string; content: string }>(`/productivity/captures/${id}`),
    addNote: (title: string, content: string) => act(api('/productivity/captures', { title, content })),
    removeCapture: (id: string) => act(api(`/productivity/captures/${id}`, undefined, 'DELETE')),
    addClip: (content: string, tags: string[]) => act(api('/productivity/clips', { content, tags })),
    removeClip: (id: string) => act(api(`/productivity/clips/${id}`, undefined, 'DELETE')),
  };
}
