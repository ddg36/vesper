import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import type { Decision } from '../scripts/rules';
import { ToolPermissionsTable, type ToolPermission } from './ToolPermissionsTable';
import { McpPendingRequests } from './McpGatewayAccess';

type Client = { id: string; label: string | null; created_at: number; decisions: Record<string, Decision> };
type CatalogTool = Pick<ToolPermission, 'name' | 'confirmation'> & { inherited_ask: boolean };
type Policy = { clients: Client[]; tools: CatalogTool[]; global_decisions: Record<string, Decision> };
const ENDPOINT = '/mcp/gateway/connector-tools';

export function McpClientPermissions() {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [selected, setSelected] = useState('*');
  const [problem, setProblem] = useState('');
  const reload = () => api<Policy>(ENDPOINT).then(value => { setPolicy(value); setProblem(''); });
  const refresh = () => { void reload().catch(reason => setProblem(errorText(reason?.code ?? reason))); };
  useEffect(() => {
    refresh();
    return onEvent(event => {
      if (['open', 'devices_changed', 'permissions_changed', 'lagged'].includes(event.type)) refresh();
    });
  }, []);

  const clients = policy?.clients ?? [];
  const client = clients.find(value => value.id === selected);
  const global = !client;
  const decisions = global ? policy?.global_decisions ?? {} : client?.decisions ?? {};
  const labelOf = (value: Client) => value.label || t('mcp.pi_client_unnamed');
  const clientLabels = Object.fromEntries(clients.map(value => [value.id, labelOf(value)]));

  return <Stack gap={3}>
    {problem && <Alert tone="err" icon="warning" onDismiss={() => setProblem('')}>{problem}</Alert>}
    {!policy && !problem && <TypographyMuted>{t('common.loading')}</TypographyMuted>}
    {policy && !clients.length && <TypographyMuted>{t('mcp.pi_clients_empty')}</TypographyMuted>}
    {policy && <>
      <Stack gap={1}>
        <Label htmlFor="mcp-tools-client">{t('mcp.pi_client')}</Label>
        <NativeSelect id="mcp-tools-client" value={global || !client ? '*' : client.id}
          onChange={(event: any) => setSelected(event.currentTarget.value)}>
          <option value="*">{t('mcp.connector_all_clients')}</option>
          {clients.map(value => <option value={value.id} key={value.id}>
            {clients.some(other => other.id !== value.id && labelOf(other) === labelOf(value))
              ? labelOf(value) + ' · ' + new Date(value.created_at).toLocaleString() : labelOf(value)}
          </option>)}
        </NativeSelect>
      </Stack>
      <TypographyMuted>{t(global ? 'mcp.connector_all_help' : 'mcp.connector_tools_help')}</TypographyMuted>
      <ToolPermissionsTable key={global ? '*' : client?.id} tools={(policy?.tools ?? []).map(tool => {
        const effective = decisions[tool.name] ?? (!global ? policy.global_decisions[tool.name] : undefined);
        // A standing connector rule answers ordinary confirmation gates.
        // Protected browser actions retain their separate action-level check.
        const confirmation = effective === 'deny' ? null
          : effective === 'allow' && (tool.confirmation === 'always' || tool.confirmation === 'high')
            ? null : tool.confirmation;
        return {
          ...tool, confirmation,
          confirmationLabel: confirmation === 'always' || confirmation === 'high'
            ? t('mcp.confirm_unless_allowed') : undefined,
          decision: decisions[tool.name] ?? 'inherit',
          inheritLabel: !global && policy.global_decisions[tool.name]
            ? t('mcp.connector_inherit_global', { decision: t('rules.decision_' + policy.global_decisions[tool.name]) })
            : t(tool.inherited_ask ? 'mcp.connector_default_ask' : 'mcp.connector_inherit'),
        };
      })} save={async (tools, decision) => {
        await api(ENDPOINT, { client_id: global ? '*' : client?.id, tools, decision }, 'PATCH');
        await reload();
      }} />
    </>}
    <McpPendingRequests clients={clientLabels} />
  </Stack>;
}
