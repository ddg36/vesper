// What agents and clients may do without asking: one row per rule, the
// decision editable in place. Defaults can change but not go away.
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../i18n';
import { isDefault, type Decision, type Rule, useRules } from '../scripts/rules';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';

const RISK_BADGE: Record<string, string> = { low: 'secondary', medium: 'blue', high: 'destructive' };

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

export function Rules() {
  const { rules, error, setDecision, remove } = useRules();
  if (!rules) return error ? <Alert tone="err" icon="warning">{errorText(error)}</Alert> : null;
  return (
    <Stack as="section" gap={3}>
      <TypographyMuted>{t('rules.intro')}</TypographyMuted>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <Table>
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
          {rules.map(rule => (
            <TableRow key={rule.id}>
              <TableCell><What rule={rule} /></TableCell>
              <TableCell>{rule.chat_id ? t('rules.in_chat', { chat: rule.chat_title || t('rules.untitled_chat') }) : t('rules.everywhere')}</TableCell>
              <TableCell>{rule.risk ? <Badge variant={RISK_BADGE[rule.risk] ?? 'outline'}>{t(`approval.risk_${rule.risk}`)}</Badge> : t('rules.any_risk')}</TableCell>
              <TableCell>
                <NativeSelect value={rule.decision} onChange={(e: any) => setDecision(rule.id, e.currentTarget.value as Decision)}>
                  {(['allow', 'ask', 'deny'] as const).map(d => <option key={d} value={d}>{t(`rules.decision_${d}`)}</option>)}
                </NativeSelect>
              </TableCell>
              <TableCell><Badge variant="outline">{t(isDefault(rule) ? 'rules.origin_default' : `rules.origin_${rule.origin}`)}</Badge></TableCell>
              <TableCell>
                {!isDefault(rule) && <Button iconOnly variant="ghost" icon="trash" title={t('rules.delete')} aria-label={t('rules.delete')} onClick={() => remove(rule.id)} />}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Stack>
  );
}
