// Open notifications of the user (/api/notifications), live on every device
// through `notifications_changed` on /api/events. Approvals are not here:
// the approvals strip answers them.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import type { Link } from '../../../navigate';

export interface Notification {
  id: string;
  level: 'action' | 'problem' | 'info';
  kind: string;
  message_key: string;
  params: Record<string, string | number | null>;
  fallback_text: string;
  link: Link | null;
  occurrences: number;
  read_at: number | null;
  updated_at: number;
}

export function useNotifications() {
  const [list, setList] = useState<Notification[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const reload = () => api<Notification[]>('/notifications').then(items => {
    setList(items);
    setLoaded(true);
    setError(false);
  }, () => {
    // Do not present an empty inbox when the backend request actually failed.
    setLoaded(true);
    setError(true);
  });

  useEffect(() => {
    void reload();
    const onResume = () => { if (document.visibilityState === 'visible') void reload(); };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    const unsubscribe = onEvent(event => {
      if (event.type === 'open' || event.type === 'notifications_changed' || event.type === 'lagged') void reload();
    });
    return () => {
      unsubscribe();
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
    };
  }, []);

  const change = (id: string, action: 'read' | 'dismiss') => api(`/notifications/${id}/${action}`, {}).then(reload, reload);
  return {
    list,
    loaded,
    error,
    reload,
    unread: list.filter(n => !n.read_at).length,
    read: (id: string) => change(id, 'read'),
    dismiss: (id: string) => change(id, 'dismiss'),
  };
}
