// The person's missions (/api/ai-chat/missions): kept on the server, changed
// here first so typing never waits for it.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../../api';
import type { Mission } from './missions';

export function useMissions() {
  const [missions, setMissions] = useState<Mission[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: any) => setError(e?.code ?? String(e));
  const reload = () => api<Mission[]>('/ai-chat/missions').then(setMissions, fail);
  useEffect(() => { reload(); }, []);
  return {
    missions, error,
    create: async (title: string) => {
      const m = await api<Mission>('/ai-chat/missions', { title });
      setMissions(ms => [m, ...(ms ?? [])]);
      return m;
    },
    save: (id: string, patch: Partial<Pick<Mission, 'title' | 'objective' | 'steps'>>) => {
      setMissions(ms => ms?.map(m => (m.id === id ? { ...m, ...patch } : m)) ?? ms);
      return api<Mission>(`/ai-chat/missions/${id}`, patch, 'PATCH').then(m => { setError(null); return m; }, e => { fail(e); reload(); });
    },
    remove: (id: string) => api(`/ai-chat/missions/${id}`, undefined, 'DELETE').then(() => setMissions(ms => ms?.filter(m => m.id !== id) ?? ms), fail),
  };
}
