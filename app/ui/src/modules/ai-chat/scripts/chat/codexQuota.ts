// Account quota from Codex, separate from Pi's model context window.
export interface CodexQuotaWindow {
  usedPercent: number;
  remainingPercent: number;
  windowMinutes: number | null;
  resetsAt: number | null; // Unix seconds, not milliseconds.
}
export interface CodexQuotaSnapshot {
  primary: CodexQuotaWindow | null;
  secondary: CodexQuotaWindow | null;
  ordinaryUsageAllowed: boolean | null;
  fetchedAt: number; // Unix seconds.
  source: 'codex_app_server';
}
export type QuotaLevel = 'ok' | 'low' | 'critical' | 'unknown';

const percent = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 100;

export const quotaLevel = (remaining: number | null): QuotaLevel =>
  remaining === null || !percent(remaining) ? 'unknown' :
  remaining <= 10 ? 'critical' : remaining <= 25 ? 'low' : 'ok';

export const quotaPercent = (remaining: unknown): string =>
  percent(remaining) ? `${Math.round(remaining)}%` : '—';

export function validWindow(raw: unknown): CodexQuotaWindow | null {
  if (!raw || typeof raw !== 'object') return null;
  const w = raw as Partial<CodexQuotaWindow>;
  if (!percent(w.remainingPercent) || !percent(w.usedPercent)) return null;
  return {
    usedPercent: w.usedPercent,
    remainingPercent: w.remainingPercent,
    windowMinutes: typeof w.windowMinutes === 'number' && w.windowMinutes > 0 ? w.windowMinutes : null,
    resetsAt: typeof w.resetsAt === 'number' && Number.isFinite(w.resetsAt) && w.resetsAt > 0 ? w.resetsAt : null,
  };
}

export function validQuota(raw: unknown): CodexQuotaSnapshot | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Partial<CodexQuotaSnapshot>;
  if (q.source !== 'codex_app_server') return null;
  const primary = validWindow(q.primary);
  const secondary = validWindow(q.secondary);
  if (!primary && !secondary) return null;
  return {
    primary, secondary,
    ordinaryUsageAllowed: typeof q.ordinaryUsageAllowed === 'boolean' ? q.ordinaryUsageAllowed : null,
    fetchedAt: typeof q.fetchedAt === 'number' && Number.isFinite(q.fetchedAt) ? q.fetchedAt : 0,
    source: 'codex_app_server',
  };
}
