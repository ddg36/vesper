// Permissions for external AI clients calling Vesper's own HTTPS MCP gateway.
// Authorization stays on the backend; this screen only changes the person's policy.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import { canAlwaysAllowMcpApproval, useApprovals } from '../../navbar/scripts/approvals';

type Mode = 'allow' | 'ask' | 'deny';
interface AccessStatus {
  decision: Mode;
}

export function McpGatewayAccess() {
  const [status, setStatus] = useState<AccessStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = () => api<AccessStatus>('/mcp/gateway/access')
    .then(value => { setStatus(value); setError(''); }, reason => setError(errorText(reason?.code ?? String(reason))));
  useEffect(() => {
    reload();
    return onEvent(event => {
      if (['open', 'permissions_changed', 'lagged'].includes(event.type)) reload();
    });
  }, []);
  const setMode = (decision: string) => {
    if (!['allow', 'ask', 'deny'].includes(decision) || busy) return;
    setBusy(true);
    api('/mcp/gateway/access', { decision }, 'PATCH')
      .then(reload, reason => setError(errorText(reason?.code ?? String(reason))))
      .finally(() => setBusy(false));
  };
  return <Card size="sm">
    <CardHeader><CardTitle>{t('mcp.gateway_access_title')}</CardTitle></CardHeader>
    <CardContent><Stack gap={3}>
      <TypographyMuted>{t('mcp.gateway_access_intro')}</TypographyMuted>
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError('')}>{error}</Alert>}
      {!status && !error && <TypographyMuted>{t('common.loading')}</TypographyMuted>}
      {status && <>
        <Label htmlFor="mcp-gateway-policy">{t('mcp.gateway_policy_label')}</Label>
        <NativeSelect id="mcp-gateway-policy" value={status.decision} disabled={busy}
          onChange={(event: any) => setMode(event.currentTarget.value)}>
          {(['allow', 'ask', 'deny'] as const).map(choice =>
            <option value={choice} key={choice}>{t('mcp.gateway_choice_' + choice)}</option>)}
        </NativeSelect>
        <TypographyMuted>{t('mcp.gateway_policy_' + status.decision)}</TypographyMuted>
      </>}
    </Stack></CardContent>
  </Card>;
}

export function McpPendingRequests({ clients }: { clients: Record<string, string> }) {
  const { pending, answer } = useApprovals();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requests = pending.filter(({ action, command }) => action === 'permission' && command.client === 'mcp');
  const respond = (id: string, approved: boolean, allowForMcpClient = false) => {
    if (busy) return;
    setBusy(true);
    setError('');
    answer(id, approved, false, allowForMcpClient).catch(reason => setError(errorText(reason?.code ?? String(reason))))
      .finally(() => setBusy(false));
  };
  return <Card size="sm">
    <CardHeader><CardTitle>{t('mcp.pending_title')}</CardTitle></CardHeader>
    <CardContent><Stack gap={2}>
      {requests.length === 0 && <TypographyMuted>{t('mcp.pending_empty')}</TypographyMuted>}
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError('')}>{error}</Alert>}
      {requests.map(request => <Row key={request.id} gap={2} wrap align="center">
        <Stack gap={1} grow minW={170}>
          <TypographyInlineCode>{request.command.target?.replace(/^mcp\.remote\./, '')}</TypographyInlineCode>
          <TypographyMuted>{(request.session_id && clients[request.session_id]) || t('mcp.pi_client_unnamed')}</TypographyMuted>
          {request.command.resource && <TypographyMuted>{request.command.resource}</TypographyMuted>}
        </Stack>
        <Button size="sm" disabled={busy} onClick={() => respond(request.id, true)}>{t('mcp.allow_once')}</Button>
        {canAlwaysAllowMcpApproval(request) &&
          <Button size="sm" variant="outline" disabled={busy}
            onClick={() => respond(request.id, true, true)}>{t('mcp.allow_always_for_client')}</Button>}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => respond(request.id, false)}>{t('rules.decision_deny')}</Button>
      </Row>)}
    </Stack></CardContent>
  </Card>;
}
