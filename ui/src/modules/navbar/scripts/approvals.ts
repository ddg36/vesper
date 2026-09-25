// Pending approvals of the user, live on every device: loaded from
// /api/approvals, kept current by /api/events (SSE). Answering one closes it
// everywhere (the server publishes approval_resolved).
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';
import { onEvent } from '../../../events';

export interface Approval {
  id: string;
  action: string;
  chat_id: string | null;
  command: { scope?: string; target?: string; resource?: string; risk?: string };
  created_at: number;
  expires_at: number;
}

export function useApprovals() {
  const [pending, setPending] = useState<Approval[]>([]);

  useEffect(() => {
    const reload = () => api<Approval[]>('/approvals').then(setPending, () => {});
    reload();
    const off = onEvent(event => {
      if (event.type === 'open') reload();
      else if (event.type === 'approval_requested') setPending(list => [...list.filter(a => a.id !== event.approval.id), event.approval]);
      else if (event.type === 'approval_resolved') setPending(list => list.filter(a => a.id !== event.approval.id));
      else if (event.type === 'lagged') reload();
    });
    // Expired requests leave on their own.
    const tick = setInterval(() => setPending(list => list.filter(a => a.expires_at > Date.now())), 30_000);
    return () => {
      off();
      clearInterval(tick);
    };
  }, []);

  const answer = (id: string, approved: boolean, remember = false) =>
    api(`/approvals/${id}`, { approved, remember }).finally(() => setPending(list => list.filter(a => a.id !== id)));

  return { pending, answer };
}
