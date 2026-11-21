// The phone's link to a PC (/api/pc-link): where the AI side of vesper runs. The phone's own backend holds the PC
// session and forwards the PC's routes; a one-time mobile pairing code is redeemed in Rust.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';

export interface PcStatus { linked: boolean; enabled?: boolean; url?: string; reachable?: boolean; signed_in?: boolean; pc_user?: string; revocation_pending?: boolean }

const REFRESH_MS = 20_000;

/** vesper on a phone (the Android app): the one place a PC link makes sense. */
export const onAPhone = () => /Android/i.test(navigator.userAgent);

export function usePcLink() {
  const [status, setStatus] = useState<PcStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fail = (err: any) => setError(err.code ?? String(err));
  const reload = () => api<PcStatus>('/pc-link/status').then(next => { setStatus(next); setError(null); }, fail);

  useEffect(() => {
    // Stop polling while hidden and refresh once the window becomes visible.
    const reloadIfVisible = () => {
      if (document.visibilityState !== 'hidden') void reload();
    };
    reloadIfVisible();
    const timer = setInterval(reloadIfVisible, REFRESH_MS);
    document.addEventListener('visibilitychange', reloadIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', reloadIfVisible);
    };
  }, []);

  return {
    status,
    error,
    busy,
    link: async (url: string, code: string, label: string) => {
      setBusy(true);
      setError(null);
      try {
        await api('/pc-link', { url, code, label: label || undefined }, 'PUT');
        await reload();
      } catch (err) {
        fail(err);
      } finally {
        setBusy(false);
      }
    },
    unlink: () => api('/pc-link', undefined, 'DELETE').then(reload, fail),
  };
}
