import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import { McpPendingRequests } from './McpGatewayAccess';

type Decision = 'ask' | 'allow' | 'deny';
type Client = { id: string; label: string | null; created_at: number; decisions: Record<string, Decision> };
type Policy = { clients: Client[]; tools: string[] };
const ENDPOINT = '/mcp/gateway/pi-permissions';

export function McpPiPermissions({ requestedClientId = '' }: { requestedClientId?: string }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const report = (reason: any) => setError(errorText(reason?.code ?? String(reason)));
  const reload = () => api<Policy>(ENDPOINT).then(setPolicy);

  useEffect(() => { setSelected(requestedClientId); }, [requestedClientId]);
  useEffect(() => {
    reload().catch(report);
    return onEvent(event => {
      if (['open', 'devices_changed', 'permissions_changed', 'lagged'].includes(event.type)) reload().catch(report);
    });
  }, []);

  const clients = policy?.clients ?? [];
  const client = clients.find(value => value.id === selected) ?? clients[0];
  const labelOf = (value: Client) => value.label || t('mcp.pi_client_unnamed');
  const clientLabels = Object.fromEntries(clients.map(value => [value.id, labelOf(value)]));
  const update = (tool: string, decision: Decision) => {
    if (busy || !client) return;
    setBusy(true);
    setError('');
    api(ENDPOINT, { client_id: client.id, tool, decision }, 'PATCH').then(reload).catch(report)
      .finally(() => setBusy(false));
  };
  return <><Card size="sm">
    <CardHeader><CardTitle>{t('mcp.pi_permissions_title')}</CardTitle></CardHeader>
    <CardContent><Stack gap={3}>
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError('')}>{error}</Alert>}
      {!policy && !error && <TypographyMuted>{t('common.loading')}</TypographyMuted>}
      {policy && !client && <TypographyMuted>{t('mcp.pi_clients_empty')}</TypographyMuted>}
      {client && <>
        <Stack gap={1}>
          <Label htmlFor="mcp-pi-permissions-client">{t('mcp.pi_client')}</Label>
          <NativeSelect id="mcp-pi-permissions-client" value={client.id} disabled={busy}
            onChange={(event: any) => setSelected(event.currentTarget.value)}>
            {clients.map(value => <option value={value.id} key={value.id}>
              {clients.some(other => other.id !== value.id && labelOf(other) === labelOf(value))
                ? labelOf(value) + ' · ' + new Date(value.created_at).toLocaleString() : labelOf(value)}
            </option>)}
          </NativeSelect>
        </Stack>
        <TypographyMuted>{t('mcp.pi_permissions_hint')}</TypographyMuted>
        <Table>
          <TableHeader><TableRow><TableHead>{t('rules.what')}</TableHead><TableHead>{t('rules.decision')}</TableHead></TableRow></TableHeader>
          <TableBody>{policy?.tools.map(tool => <TableRow key={tool}>
            <TableCell>{tool}</TableCell>
            <TableCell>
              <NativeSelect value={client.decisions[tool]} disabled={busy}
                aria-label={t('mcp.pi_tool_permission', { tool })}
                onChange={(event: any) => update(tool, event.currentTarget.value)}>
                <option value="ask">{t('rules.decision_ask')}</option>
                <option value="allow">{t('mcp.allow_always')}</option>
                <option value="deny">{t('rules.decision_deny')}</option>
              </NativeSelect>
            </TableCell>
          </TableRow>)}</TableBody>
        </Table>
      </>}
    </Stack></CardContent>
  </Card><McpPendingRequests clients={clientLabels}/></>;
}
