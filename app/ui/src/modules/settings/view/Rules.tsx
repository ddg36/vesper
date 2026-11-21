// What agents and clients may do without asking: one row per rule, the
// decision editable in place. Defaults can change but not go away.
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import type { ComponentChildren } from 'preact';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { isAuroraNativeRule, isDefault, type Decision, type Rule, useRules } from '../scripts/rules';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const RISK_BADGE: Record<string, string> = { low: 'secondary', medium: 'blue', high: 'destructive' };

export type RuleChoice = Decision | 'inherit';
export type RuleRow = {
  id: string;
  label: string;
  what?: ComponentChildren;
  where: string;
  risk: string;
  decision: RuleChoice;
  origin: string;
  inheritLabel?: string;
  remove?: () => void;
  update: (decision: RuleChoice) => void;
};

export function RuleTable({ rows, disabled }: { rows: RuleRow[]; disabled?: boolean }) {
  return <Table>
    <TableHeader>
      <TableRow>
        <TableHead>{t('rules.what')}</TableHead>
        <TableHead>{t('rules.where')}</TableHead>
        <TableHead>{t('rules.risk')}</TableHead>
        <TableHead>{t('rules.decision')}</TableHead>
        <TableHead>{t('rules.origin')}</TableHead>
        <TableHead />
      </TableRow>
    </TableHeader>
    <TableBody>
      {rows.map(row => <TableRow key={row.id}>
        <TableCell>{row.what ?? row.label}</TableCell>
        <TableCell>{row.where}</TableCell>
        <TableCell>{row.risk ? <Badge variant={RISK_BADGE[row.risk] ?? 'outline'}>{t(`approval.risk_${row.risk}`, row.risk)}</Badge> : t('rules.any_risk')}</TableCell>
        <TableCell>
          <NativeSelect value={row.decision} disabled={disabled}
            aria-label={t('rules.decision_for', { name: row.label })}
            onChange={(event: any) => row.update(event.currentTarget.value as RuleChoice)}>
            {row.inheritLabel && <option value="inherit">{row.inheritLabel}</option>}
            {(['allow','ask','deny'] as const).map(choice =>
              <option key={choice} value={choice}>{t('rules.decision_' + choice)}</option>)}
          </NativeSelect>
        </TableCell>
        <TableCell><Badge variant="outline">{row.origin}</Badge></TableCell>
        <TableCell>{row.remove && <Button iconOnly variant="ghost" icon="trash" disabled={disabled}
          title={t('rules.delete')} aria-label={t('rules.delete_for', { name: row.label })} onClick={row.remove} />}</TableCell>
      </TableRow>)}
    </TableBody>
  </Table>;
}

export function ruleWhere(rule: Rule) {
  const chat = rule.chat_id ? t('rules.in_chat', { chat: rule.chat_title || t('rules.untitled_chat') }) : '';
  const client = rule.client ? t('rules.for_client', { client: rule.client }) : '';
  return [chat, client].filter(Boolean).join(' · ') || t('rules.everywhere');
}

function What({ rule }: { rule: Rule }) {
  if (isDefault(rule)) return <span>{t(`rules.default_${rule.risk}`)}</span>;
  const key = `approval.target.${rule.target}`;
  const target = t(key) === key ? rule.target : t(key);
  return (
    <span>
      {rule.scope !== '*' && <Badge variant="outline">{rule.scope}</Badge>} {target === '*' ? t('rules.anything') : target}
      {rule.resource && <div class="vesper-rule-resource"><TypographyInlineCode>{rule.resource}</TypographyInlineCode></div>}
    </span>
  );
}

export function Rules({ mcp = false }: { mcp?: boolean }) {
  const { rules, error, setDecision, remove } = useRules();
  if (!rules) return error ? <Alert tone="err" icon="warning">{errorText(error)}</Alert> : null;
  const visible = mcp
    ? rules.filter(rule => rule.scope === 'mcp' && rule.target !== 'mcp.remote.*'
      && !rule.target.startsWith('mcp.aurora.') && !rule.target.startsWith('mcp.pi.')
      && !rule.target.startsWith('mcp.connector.'))
    : rules.filter(rule => rule.scope !== 'mcp' && !isAuroraNativeRule(rule));
  return (
    <Stack as="section" gap={3}>
      <TypographyMuted>{t('rules.intro')}</TypographyMuted>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      {visible.length > 0 ? <RuleTable rows={visible.map(rule => ({
        id: rule.id,
        label: isDefault(rule) ? t(`rules.default_${rule.risk}`) : rule.target,
        what: <What rule={rule} />,
        where: ruleWhere(rule),
        risk: rule.risk,
        decision: rule.decision,
        origin: t(isDefault(rule) ? 'rules.origin_default' : `rules.origin_${rule.origin}`),
        update: decision => { if (decision !== 'inherit') void setDecision(rule.id, decision); },
        remove: isDefault(rule) ? undefined : () => { void remove(rule.id); },
      }))} /> : <TypographyMuted>{t('rules.empty')}</TypographyMuted>}
    </Stack>
  );
}
