// The footer's status (/api/footer/status), refreshed every few seconds while the page is visible.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';

export interface Gpu { name: string; usage: number | null; temp: number | null; mem_used_mb: number | null; mem_total_mb: number | null; power_w: number | null }
export interface Status {
  pi: { running: number; busy: number };
  broken_features: Record<string, string>;
  machine: { cpu: { usage: number; threads: number; temp: number | null }; ram: { used_mb: number; total_mb: number }; gpus: Gpu[]; uptime_s: number };
}

const EVERY_MS = 5000;

export function useStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => { if (document.visibilityState === 'visible') api<Status>('/footer/status').then(s => live && setStatus(s), () => {}); };
    load();
    const timer = setInterval(load, EVERY_MS);
    return () => { live = false; clearInterval(timer); };
  }, []);
  return status;
}
