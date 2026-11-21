// The footer's status (/api/footer/status), refreshed every few seconds while the page is visible;
// one poll for every view that reads it (the footer, each chat's automatic pictures).
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';

export interface Gpu { name: string; usage: number | null; temp: number | null; mem_used_mb: number | null; mem_total_mb: number | null; power_w: number | null }
export interface Status {
  pi: { running: number; busy: number };
  broken_features: Record<string, string>;
  machine: { cpu: { usage: number; threads: number; temp: number | null }; ram: { used_mb: number; total_mb: number }; gpus: Gpu[]; uptime_s: number };
  /** The RAM vesper itself holds (Linux; null elsewhere): the backend, what it started (Pis, terminals), its window. */
  vesper: { total_mb: number; backend_mb: number; children_mb: number; window_mb: number } | null;
  /** Threads waiting on the disk and who holds them (Linux; null elsewhere). */
  io?: { blocked: number; load: number | null; top: { name: string; threads: number }[] } | null;
}

const EVERY_MS = 5000;
/** Threads stuck on the disk at once: past this, something is choking it. */
export const STUCK = 20;

/** The machine under heavy load (a game, a build): the CPU near full, the disk choked, or far more waiting than threads. */
export function strained(s: Status | null): boolean {
  if (!s) return false;
  const { cpu } = s.machine;
  return cpu.usage >= 90 || (s.io?.blocked ?? 0) >= STUCK || (s.io?.load != null && cpu.threads > 0 && s.io.load > cpu.threads * 2);
}

let last: Status | null = null;
const readers = new Set<(s: Status) => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let inFlight = false;
let generation = 0;
const poll = () => {
  if (inFlight || !readers.size || document.visibilityState !== 'visible') return;
  inFlight = true;
  const started = generation;
  api<Status>('/footer/status').then(s => {
    if (generation !== started || !readers.size) return;
    last = s;
    readers.forEach(r => r(s));
  }, () => {}).finally(() => {
    inFlight = false;
    // A new mount may have waited for a request from a disposed subscription.
    if (generation !== started) poll();
  });
};
const stopTimer = () => {
  if (timer !== null) clearInterval(timer);
  timer = null;
};
const followVisibility = () => {
  if (document.visibilityState !== 'visible') { stopTimer(); return; }
  poll();
  if (readers.size && timer === null) timer = setInterval(poll, EVERY_MS);
};

export function useStatus() {
  const [status, setStatus] = useState<Status | null>(last);
  useEffect(() => {
    const first = readers.size === 0;
    readers.add(setStatus);
    setStatus(last);
    if (first) {
      document.addEventListener('visibilitychange', followVisibility);
      followVisibility();
    }
    return () => {
      readers.delete(setStatus);
      if (!readers.size) {
        generation++;
        stopTimer();
        document.removeEventListener('visibilitychange', followVisibility);
      }
    };
  }, []);
  return status;
}
