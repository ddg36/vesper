// Frame: what an agent is waiting for you to allow, under the navbar on
// every tab. "Always" / "Never" also leave a rule, so it is not asked again.
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { TypographyInlineCode } from '/ui/components/basics/typography/Typography.tsx';
import { useState } from 'preact/hooks';
import { errorText, t } from '../../../i18n';
import { navigate } from '../../../navigate';
import { canAlwaysAllowMcpApproval, canRememberApproval, useApprovals } from '../scripts/approvals';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

const RISK_BADGE: Record<string, string> = { low: 'secondary', medium: 'blue', high: 'destructive' };

// Targets that are not a tool (trust...) have their own sentence.
function title(target: string, client?: string) {
  if (client === 'mcp') return t('approval.mcp_tool', { tool: target.replace(/^mcp\.remote\./, '') });
  const key = `approval.target.${target}`;
  const text = t(key);
  return text === key ? t('approval.pi_tool', { tool: target }) : text;
}

export function Approvals() {
  const { pending, answer } = useApprovals();
  const [responding, setResponding] = useState('');
  const [problem, setProblem] = useState('');
  const respond = (id: string, approved: boolean, remember = false, allowForMcpClient = false) => {
    if (responding) return;
    setProblem('');
    setResponding(id);
    void answer(id, approved, remember, allowForMcpClient)
      .catch(error => setProblem(errorText(error?.code ?? error)))
      .finally(() => setResponding(''));
  };
  if (!pending.length) return null;
  return (
    <Stack className="vesper-approvals">
      {problem && <Alert tone="err" icon="warning" onDismiss={() => setProblem('')}>{problem}</Alert>}
      {pending.map(approval => {
        const { target = '?', resource = '', risk = 'medium', client } = approval.command;
        const rememberable = canRememberApproval(approval);
        const mcpPermission = client === 'mcp' && approval.action === 'permission';
        return (
          <Alert key={approval.id} tone={risk === 'high' ? 'err' : 'warn'} icon="warning">
            <Row gap={3} justify="between" wrap className="vesper-approval">
              <span>
                {title(target, client)} <Badge variant={RISK_BADGE[risk] ?? 'outline'}>{t(`approval.risk_${risk}`)}</Badge>
                {resource && <div class="vesper-approval-resource"><TypographyInlineCode>{resource}</TypographyInlineCode></div>}
              </span>
              <Row as="span" gap={1} wrap>
                <Button size="sm" variant="primary" disabled={!!responding} onClick={() => respond(approval.id, true)}>{t(mcpPermission ? 'mcp.allow_once' : 'approval.allow')}</Button>
                {canAlwaysAllowMcpApproval(approval) &&
                  <Button size="sm" disabled={!!responding} onClick={() => respond(approval.id, true, false, true)}>{t('mcp.allow_always_for_client')}</Button>}
                {rememberable && <Button size="sm" disabled={!!responding} onClick={() => respond(approval.id, true, true)}>{t('approval.always')}</Button>}
                <Button size="sm" disabled={!!responding} onClick={() => respond(approval.id, false)}>{t('approval.deny')}</Button>
                {mcpPermission &&
                  <Button size="sm" variant="outline" onClick={() => navigate({
                    view: 'settings', id: 'mcp-permissions', data: { mcpClientId: approval.session_id ?? undefined },
                  })}>{t('mcp.manage_permissions')}</Button>}
                {rememberable && <Button size="sm" variant="ghost" disabled={!!responding} onClick={() => respond(approval.id, false, true)}>{t('approval.never')}</Button>}
              </Row>
            </Row>
          </Alert>
        );
      })}
    </Stack>
  );
}
