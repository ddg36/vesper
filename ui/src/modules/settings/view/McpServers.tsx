// The person's MCP servers: their tools reach Pi and the relays as vesper
// tools (`mcp.<server>.<tool>`), each gated by the person's rules at the risk
// set here. Secrets never go in vesper's DB: the server's env keys are read
// from the file shown. Also how to use vesper itself as an MCP server.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';

interface Tool { name: string; description: string; risk: string; enabled: boolean }
interface Server {
  id: string; name: string; transport: 'stdio' | 'http'; command: string | null; args: string[]; url: string | null;
  env_keys: string[]; env_file: string; enabled: boolean; last_error: string | null; connected_at: number | null; tools: Tool[];
}

const RISKS = ['low', 'medium', 'high'];

function AddServer({ onAdded, onError }: { onAdded: () => void; onError: (code: string) => void }) {
  const [form, setForm] = useState({ name: '', transport: 'stdio', command: '', args: '', url: '', env_keys: '' });
  const set = (key: string) => (e: any) => setForm(f => ({ ...f, [key]: e.currentTarget.value }));
  const add = () => api<{ id: string }>('/mcp/servers', {
    name: form.name, transport: form.transport,
    command: form.transport === 'stdio' ? form.command : undefined,
    args: form.args.split('\n').map(a => a.trim()).filter(Boolean),
    url: form.transport === 'http' ? form.url : undefined,
    env_keys: form.env_keys.split(/[\s,]+/).filter(Boolean),
  }).then(({ id }) => api(`/mcp/servers/${id}/refresh`, {}).catch(() => {})).then(() => {
    setForm({ name: '', transport: 'stdio', command: '', args: '', url: '', env_keys: '' });
    onAdded();
  }, (e: any) => onError(e.code ?? String(e)));
  return (
    <Card size="sm">
      <CardHeader><CardTitle>{t('mcp.add')}</CardTitle></CardHeader>
      <CardContent>
        <Stack gap={2}>
          <Row gap={2} wrap>
            <Input value={form.name} placeholder={t('mcp.name')} aria-label={t('mcp.name')} onInput={set('name')} />
            <NativeSelect value={form.transport} aria-label={t('mcp.transport')} onChange={set('transport')}>
              <option value="stdio">{t('mcp.stdio')}</option>
              <option value="http">{t('mcp.http')}</option>
            </NativeSelect>
          </Row>
          {form.transport === 'stdio' ? (
            <>
              <Input value={form.command} placeholder={t('mcp.command')} aria-label={t('mcp.command')} onInput={set('command')} />
              <Textarea rows={3} value={form.args} placeholder={t('mcp.args')} aria-label={t('mcp.args')} onInput={set('args')} />
            </>
          ) : <Input value={form.url} placeholder="https://…/mcp" aria-label={t('mcp.url')} onInput={set('url')} />}
          <Input value={form.env_keys} placeholder={t('mcp.env_keys')} aria-label={t('mcp.env_keys')} onInput={set('env_keys')} />
          <Row><Button variant="primary" icon="plus" disabled={!form.name.trim()} onClick={add}>{t('mcp.add')}</Button></Row>
        </Stack>
      </CardContent>
    </Card>
  );
}

export function McpServers() {
  const [servers, setServers] = useState<Server[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const failed = (e: any) => setError(e.code ?? String(e));
  const reload = () => api<Server[]>('/mcp/servers').then(setServers, failed);
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'mcp_changed') reload(); }); }, []);
  const refresh = (s: Server) => { setBusy(s.id); setError(null); api(`/mcp/servers/${s.id}/refresh`, {}).then(reload, failed).finally(() => setBusy(null)); };
  const patchServer = (s: Server, body: object) => api(`/mcp/servers/${s.id}`, body, 'PATCH').then(reload, failed);
  const patchTool = (s: Server, tool: Tool, body: object) => api(`/mcp/servers/${s.id}/tools/${encodeURIComponent(tool.name)}`, body, 'PATCH').then(reload, failed);
  return (
    <Stack as="section" gap={3}>
      <TypographyMuted>{t('mcp.intro')}</TypographyMuted>
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
      {servers?.map(s => (
        <Card key={s.id} size="sm">
          <CardHeader>
            <Row gap={2} wrap>
              <CardTitle>{s.name}</CardTitle>
              <Badge variant="outline">{s.transport}</Badge>
              {s.last_error ? <Badge variant="destructive" title={s.last_error}>{t('mcp.failed')}</Badge>
                : s.connected_at ? <Badge variant="secondary">{t('mcp.tools_count', { count: s.tools.length })}</Badge> : null}
            </Row>
          </CardHeader>
          <CardContent>
            <Stack gap={2}>
              <TypographyInlineCode>{s.transport === 'stdio' ? [s.command, ...s.args].join(' ') : s.url}</TypographyInlineCode>
              {s.env_keys.length > 0 && <TypographyMuted>{t('mcp.env_hint', { keys: s.env_keys.join(', '), file: s.env_file })}</TypographyMuted>}
              {s.last_error && <Alert tone="err" icon="warning">{s.last_error}</Alert>}
              <Row gap={2} wrap>
                <Switch checked={s.enabled} onCheckedChange={(v: boolean) => patchServer(s, { enabled: v })} aria-label={t('mcp.enabled')} />
                <span>{t('mcp.enabled')}</span>
                <Button size="sm" icon="refresh" disabled={busy === s.id} onClick={() => refresh(s)}>{t(busy === s.id ? 'mcp.connecting' : 'mcp.refresh')}</Button>
                <Button size="sm" variant="ghost" icon="trash" onClick={() => api(`/mcp/servers/${s.id}`, undefined, 'DELETE').then(reload, failed)}>{t('mcp.remove')}</Button>
              </Row>
              {s.tools.map(tool => (
                <Item key={tool.name}>
                  <ItemContent>
                    <ItemTitle>{tool.name}</ItemTitle>
                    {tool.description && <ItemDescription>{tool.description}</ItemDescription>}
                  </ItemContent>
                  <ItemActions>
                    <NativeSelect value={tool.risk} aria-label={t('mcp.risk')} onChange={(e: any) => patchTool(s, tool, { risk: e.currentTarget.value })}>
                      {RISKS.map(r => <option key={r} value={r}>{t(`rules.risk.${r}`, {}, r)}</option>)}
                    </NativeSelect>
                    <Switch checked={tool.enabled} onCheckedChange={(v: boolean) => patchTool(s, tool, { enabled: v })} aria-label={t('mcp.tool_enabled')} />
                  </ItemActions>
                </Item>
              ))}
            </Stack>
          </CardContent>
        </Card>
      ))}
      <AddServer onAdded={reload} onError={setError} />
      <TypographyMuted>{t('mcp.as_server', { url: `${location.origin.replace(':1420', ':7780')}/api/mcp` })}</TypographyMuted>
    </Stack>
  );
}
