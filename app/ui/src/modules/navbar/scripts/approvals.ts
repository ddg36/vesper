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
  session_id: string | null;
  command: { scope?: string; target?: string; resource?: string; risk?: string; client?: string; rememberable?: boolean };
  created_at: number;
  expires_at: number;
}

export function canRememberApproval({ command }: Approval) {
  if (command.rememberable === false) return false;
  if (command.client !== 'mcp') return true;
  if (command.scope === 'pi') return !['bash', 'edit', 'write'].includes(command.target ?? '');
  return !(command.scope === 'mcp' && command.target?.startsWith('mcp.remote.'));
}

export function canAlwaysAllowMcpApproval({ action, command, session_id }: Approval) {
  return !!session_id && action === 'permission' && command.client === 'mcp' && command.scope === 'pi'
    && ['bash', 'edit', 'write'].includes(command.target ?? '');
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

  const answer = (id: string, approved: boolean, remember = false, allowForMcpClient = false) =>
    api(`/approvals/${id}`, { approved, remember, ...(allowForMcpClient && { allow_for_mcp_client: true }) }).then(result => {
      setPending(list => list.filter(a => a.id !== id));
      return result;
    });

  return { pending, answer };
}
