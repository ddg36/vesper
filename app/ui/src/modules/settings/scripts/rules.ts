// The person's permission rules (/api/permissions/rules): the 3 per-risk
// defaults, the ones remembered from "always / never", and any other. Edits
// reach every device through `permissions_changed` on /api/events.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../../../api';
import { onEvent } from '../../../events';

export type Decision = 'allow' | 'ask' | 'deny';

export interface Rule {
  id: string;
  scope: string;
  target: string;
  resource: string;
  client: string;
  chat_id: string | null;
  chat_title: string | null;
  risk: string;
  decision: Decision;
  origin: 'config' | 'remembered';
  created_at: number;
}

export const isDefault = (rule: Rule) => rule.id.startsWith('default-');
export const isAuroraNativeRule = (rule: Rule) =>
  rule.scope === 'tool' && (rule.target.startsWith('aurora.') || rule.target === 'ui_studio');

export function useRules() {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => api<Rule[]>('/permissions/rules').then(
    value => { setRules(value); setError(null); },
    err => setError(err.code ?? String(err)),
  );

  useEffect(() => {
    reload();
    return onEvent(event => {
      if (event.type === 'open' || event.type === 'permissions_changed' || event.type === 'lagged') reload();
    });
  }, []);

  const act = (request: Promise<unknown>) => request.then(reload, err => setError(err.code ?? String(err)));
  return {
    rules,
    error,
    reload,
    setDecision: (id: string, decision: Decision) => act(api(`/permissions/rules/${id}`, { decision }, 'PATCH')),
    remove: (id: string) => act(api(`/permissions/rules/${id}`, undefined, 'DELETE')),
  };
}
