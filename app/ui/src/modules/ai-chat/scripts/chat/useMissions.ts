// The person's missions (/api/ai-chat/missions): kept on the server, changed
// here first so typing never waits for it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';
import type { Mission } from './missions';

export function useMissions() {
  const [missions, setMissions] = useState<Mission[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fail = (e: any) => setError(e?.code ?? String(e));
  const reload = () => api<Mission[]>('/ai-chat/missions').then(setMissions, fail);
  // Background updates must not replace the person's optimistic text edits.
  const edits = useRef(new Map<string, number>());
  const pending = useRef(new Map<string, Set<Promise<unknown>>>());
  const reads = useRef(0);
  const revision = (id: string) => edits.current.get(id) ?? 0;
  const bump = (id: string) => { const n = revision(id) + 1; edits.current.set(id, n); return n; };
  const planFields = (m: Mission) => ({ plan_status: m.plan_status, plan_result: m.plan_result, plan_model: m.plan_model, auto_plan: m.auto_plan });
  const refreshPlans = async () => {
    const seq = ++reads.current;
    const before = new Map(edits.current);
    const rows = await api<Mission[]>('/ai-chat/missions');
    if (seq !== reads.current) return;
    const byId = new Map(rows.map(m => [m.id, m]));
    setMissions(ms => ms?.map(m => {
      const row = byId.get(m.id);
      return row && revision(m.id) === (before.get(m.id) ?? 0) && !pending.current.get(m.id)?.size
        ? { ...m, ...planFields(row) } : m;
    }) ?? ms);
  };
  useEffect(() => {
    reload();
    return onEvent(e => {
      if (['mission_plan_changed', 'open', 'lagged'].includes(e.type)) void refreshPlans().catch(fail);
    });
  }, []);
  return {
    missions, error,
    create: async (title: string) => {
      const m = await api<Mission>('/ai-chat/missions', { title });
      setMissions(ms => [m, ...(ms ?? [])]);
      return m;
    },
    save: (id: string, patch: Partial<Pick<Mission, 'title' | 'objective' | 'steps'>>) => {
      const rev = bump(id);
      const activePlan = missions?.some(m => m.id === id && (m.auto_plan || ['queued', 'running'].includes(m.plan_status)));
      setMissions(ms => ms?.map(m => m.id === id ? {
        ...m, ...patch, plan_status: m.plan_status === 'running' ? 'running' : m.auto_plan ? 'queued' : 'idle',
        plan_result: '', plan_model: '',
      } : m) ?? ms);
      const writes = pending.current.get(id) ?? new Set<Promise<unknown>>();
      pending.current.set(id, writes);
      const request = api<Mission>(`/ai-chat/missions/${id}`, patch, 'PATCH');
      writes.add(request);
      return request.then(m => {
        if (revision(id) === rev) setMissions(ms => ms?.map(x => x.id === id ? { ...x, ...planFields(m) } : x) ?? ms);
        setError(null);
        return m;
      }, e => { fail(e); reload(); }).finally(() => {
        writes.delete(request);
        if (!writes.size) {
          pending.current.delete(id);
          if (activePlan) void refreshPlans().catch(fail);
        }
      });
    },
    plan: async (id: string) => {
      try {
        const writes = pending.current.get(id);
        if (writes?.size) await Promise.all(writes);
        const rev = bump(id);
        const m = await api<Mission>(`/ai-chat/missions/${id}/plan`, {}, 'POST');
        if (revision(id) === rev) setMissions(ms => ms?.map(x => x.id === id ? { ...x, ...planFields(m) } : x) ?? ms);
        setError(null);
        await refreshPlans();
      } catch (e) { fail(e); }
    },
    setAutoPlan: async (id: string, enabled: boolean) => {
      try {
        const writes = pending.current.get(id);
        if (writes?.size) await Promise.all(writes);
        const rev = bump(id);
        const m = await api<Mission>(`/ai-chat/missions/${id}/auto-plan`, { enabled }, 'POST');
        if (revision(id) === rev) setMissions(ms => ms?.map(x => x.id === id ? { ...x, ...planFields(m) } : x) ?? ms);
        setError(null);
        await refreshPlans();
      } catch (e) { fail(e); }
    },
    remove: (id: string) => api(`/ai-chat/missions/${id}`, undefined, 'DELETE').then(() => setMissions(ms => ms?.filter(m => m.id !== id) ?? ms), fail),
  };
}
