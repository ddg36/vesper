// Vesper-owned permissions for Aurora MCP tools. Never sends generic tool calls.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import { useApprovals } from '../../navbar/scripts/approvals';
import { isAuroraNativeRule, isDefault, type Rule, useRules } from '../scripts/rules';
import { RuleTable, ruleWhere, type RuleChoice, type RuleRow } from './Rules';
import { ToolPermissionsTable, type ToolPermission } from './ToolPermissionsTable';

type Audit = { action: string; tool: string | null; risk?: string | null; decision: string | null; created_at: number };
type History = { id: string; tool: string | null; status: string; created_at: number };
const PREFIX = 'mcp.aurora.';
const RISKS = ['low', 'medium', 'high'];
const nameOf = (target: string) => target.startsWith(PREFIX) ? target.slice(PREFIX.length) : target;
const riskLabel = (risk: string) => t('settings.aurora_rules.risk_default', { risk: t('approval.risk_' + risk) });
const actionText = (action: string) => t('settings.aurora_rules.' + action.split('.').pop(), action);

function isAuroraRule(rule: Rule) {
  return rule.scope === 'mcp' && rule.target.startsWith(PREFIX);
}
function globalRule(rule: Rule, tool: string, risk: string) {
  return isAuroraRule(rule) && rule.target === PREFIX + tool && !rule.client && !rule.resource && rule.risk === risk && !rule.chat_id;
}
const ruleEndpoint = (rule: Rule) =>
  (isAuroraRule(rule) ? '/permissions/aurora-rules/' : '/permissions/rules/') + encodeURIComponent(rule.id);
function errorOf(value: any) {
  return errorText(value?.code ?? value?.message ?? String(value));
}

export function AuroraToolPermissions() {
  const { rules, error: rulesError, reload: reloadRules } = useRules();
  const { pending, answer } = useApprovals();
  const [tools, setTools] = useState<Pick<ToolPermission, 'name' | 'confirmation'>[]>([]);
  const [events, setEvents] = useState<Audit[]>([]);
  const [history, setHistory] = useState<History[]>([]);
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [supported, setSupported] = useState(false);
  const reload = () => Promise.all([
      api<Pick<ToolPermission, 'name' | 'confirmation'>[]>('/permissions/aurora-tool-policy'),
      api<Audit[]>('/permissions/aurora-events'),
      api<History[]>('/permissions/history'),
    ]).then(([all, records, requests]) => {
      if (!Array.isArray(all) || !Array.isArray(records) || !Array.isArray(requests)) {
        throw new Error(t('settings.aurora_rules.backend_upgrade'));
      }
      setSupported(true);
      setTools(all);
      setEvents(records);
      setHistory(requests.filter(e => e.tool && (e.tool.startsWith(PREFIX) || all.some(tool => tool.name === e.tool))).slice(0, 20));
      setLoaded(true);
      setProblem('');
    }).catch(e => {
      setSupported(false);
      setProblem(errorOf(e));
      setLoaded(true);
    });
  useEffect(() => {
    reload();
    return onEvent(e => {
      if (['open', 'mcp_changed', 'permissions_changed', 'approval_requested', 'approval_resolved', 'lagged'].includes(e.type)) reload();
    });
  }, []);

  const matching = (rules ?? []).filter(rule => isAuroraRule(rule) || isAuroraNativeRule(rule));
  const auroraPending = pending.filter(({ action, command }) => action === 'permission' && command.client !== 'mcp' && command.target && (
    (command.scope === 'mcp' && command.target.startsWith(PREFIX)) ||
    (command.scope === 'tool' && tools.some(tool => tool.name === command.target))
  ));
  const apply = (key: string, request: Promise<unknown>) => {
    setBusy(key);
    setProblem('');
    return request.then(async () => { await Promise.all([reloadRules(), reload()]); })
      .catch(e => setProblem(errorOf(e))).finally(() => setBusy(''));
  };
  const remove = (rule: Rule) =>
    apply(rule.id, api(ruleEndpoint(rule), undefined, 'DELETE'));
  const setGlobal = (tool: string, risk: string, rule: Rule | undefined, decision: RuleChoice) => {
    if (decision === 'inherit') {
      if (rule) void remove(rule);
    } else {
      void apply(rule?.id ?? tool, api('/permissions/aurora-rules', { tool, risk, decision }));
    }
  };

  const assigned = new Set<string>();
  const globalRow = (tool: string, risk: string, label: string): RuleRow => {
    const rule = matching.find(value => globalRule(value, tool, risk));
    if (rule) assigned.add(rule.id);
    const inherited = risk && rules?.find(value => isDefault(value) && value.risk === risk)?.decision;
    return {
      id: tool + ':' + risk, label, risk, where: t('rules.everywhere'),
      inheritLabel: inherited ? t('settings.aurora_rules.inherit_vesper', { decision: t('rules.decision_' + inherited) }) :
        t('settings.aurora_rules.inherit'),
      decision: rule?.decision ?? 'inherit',
      origin: t(rule ? 'rules.origin_' + rule.origin : 'rules.origin_default'),
      update: decision => setGlobal(tool, risk, rule, decision),
    };
  };
  const defaults = RISKS.map(risk => globalRow('*', risk, riskLabel(risk)));
  const known: ToolPermission[] = tools.map(tool => {
    const row = globalRow(tool.name, '', tool.name);
    return { ...tool, decision: row.decision, inheritLabel: row.inheritLabel ?? t('settings.aurora_rules.inherit') };
  });
  const saved: RuleRow[] = matching.filter(rule => !assigned.has(rule.id)).map(rule => ({
    id: rule.id, label: nameOf(rule.target), risk: rule.risk, where: ruleWhere(rule),
    what: <Stack gap={1}>{nameOf(rule.target)}{rule.resource && <TypographyInlineCode>{rule.resource}</TypographyInlineCode>}</Stack>,
    decision: rule.decision, origin: t('rules.origin_' + rule.origin),
    update: decision => {
      if (decision !== 'inherit') void apply(rule.id, api(ruleEndpoint(rule), { decision }, 'PATCH'));
    },
    remove: () => { void remove(rule); },
  }));
  const disabled = !!busy || !rules || !supported;
  const saveTools = async (names: string[], decision: RuleChoice) => {
    if (decision === 'inherit') {
      const rule = matching.find(value => globalRule(value, names[0], ''));
      if (rule) await api(ruleEndpoint(rule), undefined, 'DELETE');
    } else {
      await api('/permissions/aurora-rules/bulk', { tools: names, decision });
    }
    await reloadRules();
  };

  return <Stack as="section" gap={3}>
    <Card size="sm">
      <CardHeader><CardTitle>{t('settings.aurora_rules.by_tool')}</CardTitle></CardHeader>
      <CardContent><Stack gap={3}>
        <TypographyMuted>{t('rules.shared_tool_policy')}</TypographyMuted>
        {problem && <Alert tone="err" icon="warning" onDismiss={() => setProblem('')}>{problem}</Alert>}
        {rulesError && <Alert tone="err" icon="warning">{errorText(rulesError)}</Alert>}
        {!loaded && <TypographyMuted>{t('common.loading')}</TypographyMuted>}
        {supported && <ToolPermissionsTable tools={known} disabled={disabled} save={saveTools} />}
        {!supported && loaded && <Button size="sm" variant="outline" icon="refresh" onClick={reload}>{t('settings.audit_refresh')}</Button>}
      </Stack></CardContent>
    </Card>
    {supported && <Collapsible>
      <CollapsibleTrigger>{t('settings.aurora_rules.title')}</CollapsibleTrigger>
      <CollapsibleContent><Stack gap={2}>
        <TypographyMuted>{t('settings.aurora_rules.intro')}</TypographyMuted>
        <RuleTable rows={defaults} disabled={disabled} />
      </Stack></CollapsibleContent>
    </Collapsible>}
    {saved.length > 0 && <Collapsible>
      <CollapsibleTrigger>{t('settings.aurora_rules.saved', { count: saved.length })}</CollapsibleTrigger>
      <CollapsibleContent><RuleTable rows={saved} disabled={disabled} /></CollapsibleContent>
    </Collapsible>}
    {auroraPending.length > 0 && <Card size="sm">
      <CardHeader><CardTitle>{t('settings.aurora_rules.pending', { count: auroraPending.length })}</CardTitle></CardHeader>
      <CardContent><Stack gap={2}>
        {auroraPending.map(approval => <Row key={approval.id} align="center" gap={2} wrap>
          <Stack gap={1} grow minW={180}>
            <TypographyInlineCode>{nameOf(approval.command.target ?? '')}</TypographyInlineCode>
            {approval.command.resource && <TypographyMuted>{approval.command.resource}</TypographyMuted>}
          </Stack>
          <Button size="sm" disabled={!!busy} onClick={() => apply(approval.id, answer(approval.id, true))}>{t('mcp.allow_once')}</Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => apply(approval.id, answer(approval.id, false))}>{t('rules.decision_deny')}</Button>
        </Row>)}
      </Stack></CardContent>
    </Card>}
    <Collapsible>
      <CollapsibleTrigger>{t('settings.aurora_rules.history')}</CollapsibleTrigger>
      <CollapsibleContent><Stack gap={2}>
        {events.length === 0 && history.length === 0 && <TypographyMuted>{t('settings.audit_empty')}</TypographyMuted>}
        {events.slice(0, 15).map((event, index) => <Row key={event.created_at + ':' + index} gap={2} align="center" wrap>
          <TypographyMuted>{new Date(event.created_at).toLocaleString()}</TypographyMuted>
          {event.tool && <TypographyInlineCode>{event.tool === PREFIX + '*' && event.risk ? riskLabel(event.risk) : nameOf(event.tool)}</TypographyInlineCode>}
          <Badge variant="outline">{actionText(event.action)}{event.decision ? ': ' + t('rules.decision_' + event.decision) : ''}</Badge>
        </Row>)}
        {history.slice(0, 15).map(entry => <Row key={entry.id} gap={2} align="center" wrap>
          <TypographyMuted>{new Date(entry.created_at).toLocaleString()}</TypographyMuted>
          <TypographyInlineCode>{nameOf(entry.tool ?? '')}</TypographyInlineCode>
          <Badge variant="outline">{entry.status}</Badge>
        </Row>)}
      </Stack></CollapsibleContent>
    </Collapsible>
  </Stack>;
}
