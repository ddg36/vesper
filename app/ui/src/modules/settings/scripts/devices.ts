// The person's paired clients (browser extension, VS Code, MCP) and the
// one-time code that connects a new one (/api/pair/code). Every device
// refreshes on `devices_changed`.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';
import { onEvent } from '../../../events';

export interface Device { id: string; client: string; label: string | null; created_at: number; last_used_at: number }
export interface PairCode { code: string; expires_at: number }

export function useDevices() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [code, setCode] = useState<PairCode | null>(null);
  const [capabilities, setCapabilities] = useState<Record<string, string[]>>({});
  const [error, setError] = useState<string | null>(null);
  const fail = (err: any) => setError(err.code ?? String(err));
  const reload = () => api<Device[]>('/auth/devices').then(async next => {
    setDevices(next);
    const paired = await Promise.all(next.filter(d => d.client === 'mobile').map(async d =>
      [d.id, await api<string[]>(`/auth/devices/${encodeURIComponent(d.id)}/capabilities`)] as const
    ));
    setCapabilities(Object.fromEntries(paired));
  }).catch(fail);

  useEffect(() => {
    reload();
    return onEvent(event => {
      if (event.type === 'devices_changed') setCode(null);
      if (event.type === 'open' || event.type === 'devices_changed' || event.type === 'lagged') reload();
    });
  }, []);

  return {
    devices,
    capabilities,
    code,
    error,
    newCode: (client: string) => api<PairCode>('/pair/code', { client }).then(setCode, fail),
    revoke: (id: string) => api(`/auth/devices/${encodeURIComponent(id)}`, undefined, 'DELETE').then(reload, fail),
    setCapability: (id: string, capability: string, enabled: boolean) =>
      api(`/auth/devices/${encodeURIComponent(id)}/capabilities/${encodeURIComponent(capability)}`,
        undefined, enabled ? 'PUT' : 'DELETE').then(reload, fail),
  };
}
