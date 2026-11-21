// The person's Pi usage over a range (/api/stats/usage), reloaded when a run ends anywhere.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';

export interface Totals { runs: number; input: number; output: number; cache_read: number; cost: number; tool_calls: number; duration_ms: number }
export interface Usage {
  days: number;
  totals: Totals;
  per_day: { day: string; runs: number; input: number; output: number; cost: number }[];
  per_model: { provider: string; model: string; totals: Totals }[];
}

export function useUsage(days: number) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<Usage>(`/stats/usage?days=${days}`).then(setUsage, e => setError(e.code)); }, [days]);
  return { usage, error };
}
