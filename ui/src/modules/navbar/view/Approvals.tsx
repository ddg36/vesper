// Frame: what an agent is waiting for you to allow, under the navbar on
// every tab. "Always" / "Never" also leave a rule, so it is not asked again.
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { TypographyInlineCode } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../i18n';
import { useApprovals } from '../scripts/approvals';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

const RISK_BADGE: Record<string, string> = { low: 'secondary', medium: 'blue', high: 'destructive' };

// Targets that are not a tool (trust...) have their own sentence.
function title(target: string) {
  const key = `approval.target.${target}`;
  const text = t(key);
  return text === key ? t('approval.pi_tool', { tool: target }) : text;
}

export function Approvals() {
  const { pending, answer } = useApprovals();
  if (!pending.length) return null;
  return (
    <Stack className="vesper-approvals">
      {pending.map(approval => {
        const { target = '?', resource = '', risk = 'medium' } = approval.command;
        return (
          <Alert key={approval.id} tone={risk === 'high' ? 'err' : 'warn'} icon="warning">
            <Row gap={3} justify="between" wrap className="vesper-approval">
              <span>
                {title(target)} <Badge variant={RISK_BADGE[risk] ?? 'outline'}>{t(`approval.risk_${risk}`)}</Badge>
                {resource && <div class="vesper-approval-resource"><TypographyInlineCode>{resource}</TypographyInlineCode></div>}
              </span>
              <Row as="span" gap={1} wrap>
                <Button size="sm" variant="primary" onClick={() => answer(approval.id, true)}>{t('approval.allow')}</Button>
                <Button size="sm" onClick={() => answer(approval.id, true, true)}>{t('approval.always')}</Button>
                <Button size="sm" onClick={() => answer(approval.id, false)}>{t('approval.deny')}</Button>
                <Button size="sm" variant="ghost" onClick={() => answer(approval.id, false, true)}>{t('approval.never')}</Button>
              </Row>
            </Row>
          </Alert>
        );
      })}
    </Stack>
  );
}
