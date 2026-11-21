import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';
import { AuroraShare } from './AuroraShare';

type Host = {
  enabled: boolean; local_port: number | null; running: boolean;
  local_url: string | null; detail: string | null;
};
type Tunnel = {
  enabled: boolean; running: boolean; agent_found: boolean; token_saved: boolean;
  chatgpt_oauth: boolean;
  public_url: string; mcp_url: string; binary_path: string;
};
type TunnelForm = Pick<Tunnel, 'chatgpt_oauth' | 'public_url' | 'binary_path'> & { authtoken: string };
const key = (name: string) => t('settings.integrations.' + name);
const tunnelForm = (value?: Tunnel): TunnelForm => ({
  chatgpt_oauth: value?.chatgpt_oauth ?? false,
  public_url: value?.public_url ?? '',
  binary_path: value?.binary_path ?? '',
  authtoken: '',
});

export function McpHost() {
  const [host, setHost] = useState<Host | null>(null);
  const [tunnel, setTunnel] = useState<Tunnel | null>(null);
  const [form, setForm] = useState<TunnelForm>(() => tunnelForm());
  const [port, setPort] = useState('');
  const [token, setToken] = useState('');
  const [chatgptCode, setChatgptCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const localPort = port === '' ? null : Number(port);
  const validPort = localPort === null || (/^[0-9]{4,5}$/.test(port) && localPort >= 1024 && localPort <= 65535);
  const canLinkChatgpt = !!(tunnel?.running && tunnel.chatgpt_oauth);
  const tunnelDirty = !!tunnel && (form.public_url !== tunnel.public_url || form.binary_path !== tunnel.binary_path
    || form.chatgpt_oauth !== tunnel.chatgpt_oauth || form.authtoken.trim() !== '');

  const report = (err: any) => setProblem(errorText(err?.code ?? String(err)));
  const copy = (value: string) => void navigator.clipboard.writeText(value).catch(report);
  const readTunnel = () => api<Tunnel>('/integrations/ngrok').then(setTunnel);
  const load = () => Promise.all([
    api<Host>('/integrations').then(current => {
      setHost(current);
      setPort(current.local_port === null ? '' : String(current.local_port));
    }),
    api<Tunnel>('/integrations/ngrok').then(remote => {
      setTunnel(remote);
      setForm(tunnelForm(remote));
    }),
  ]);
  useEffect(() => { void load().catch(report); }, []);

  const act = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try { await action(); } catch (error) { report(error); }
    finally { setBusy(false); }
  };
  const applyHost = (enabled: boolean, localPort: number | null) => act(async () => {
    const value = await api<Host>('/integrations', { enabled, local_port: localPort }, 'PUT');
    setHost(value);
    if (!enabled) {
      setToken('');
      setChatgptCode('');
    }
    await readTunnel();
  });
  const applyTunnel = (options: TunnelForm & { enabled: boolean }, keepDraft = false) => act(async () => {
    const value = await api<Tunnel>('/integrations/ngrok', options, 'PUT');
    setTunnel(value);
    if (!keepDraft) setForm(tunnelForm(value));
    setChatgptCode('');
    setHost(await api<Host>('/integrations'));
  });
  const issueToken = () => act(async () => {
    const value = await api<{ token: string }>('/integrations/mcp-token', {}, 'POST');
    setToken(value.token);
  });
  const issueChatgptCode = () => act(async () => {
    const value = await api<{ code: string }>('/integrations/chatgpt-link', {}, 'POST');
    setChatgptCode(value.code);
  });
  const retry = () => act(async () => {
    setHost(await api<Host>('/integrations/retry', {}, 'POST'));
    await readTunnel();
  });
  const address = (label: string, url: string) => <Stack gap={1}>
    <TypographyMuted>{key(label)}</TypographyMuted>
    <Row gap={2} align="center" wrap>
      <TypographyInlineCode>{url}</TypographyInlineCode>
      <Button size="sm" variant="outline" aria-label={key(label + '_copy')}
        onClick={() => copy(url)}>{key('mcp_copy_url')}</Button>
    </Row>
  </Stack>;

  return <Stack gap={3}>
    {problem && <Alert tone="err" icon="warning" onDismiss={() => setProblem('')}>{problem}</Alert>}
    {!host && !problem && <TypographyMuted>{t('common.loading')}</TypographyMuted>}
    <Card size="sm">
      <CardHeader><CardTitle>{key('mcp_host_title')}</CardTitle></CardHeader>
      <CardContent><Stack gap={3}>
        <Row gap={2} align="center" justify="between">
          <Stack gap={1} grow>
            <strong>{key('mcp_enable')}</strong>
            <TypographyMuted>{key('mcp_enable_help')}</TypographyMuted>
          </Stack>
          <Switch checked={host?.enabled ?? false} disabled={!host || busy} aria-label={key('mcp_enable')}
            onCheckedChange={(enabled: boolean) => applyHost(enabled, host?.local_port ?? null)} />
        </Row>
        {host && <Badge variant={host.running ? 'secondary' : 'outline'}>
          {key(host.running ? 'mcp_listening' : host.enabled ? 'mcp_waiting_for_connection' : 'mcp_off')}
        </Badge>}
        {host && !host.enabled && tunnel?.enabled && <TypographyMuted>{key('mcp_resumes_publishing')}</TypographyMuted>}
        {host?.detail && <Alert tone="warn" icon="warning">{errorText(host.detail)}</Alert>}
        {host?.detail && <Button size="sm" variant="outline" disabled={busy} onClick={retry}>{key('retry')}</Button>}
        {host?.local_url && address('mcp_local_url', host.local_url)}
        {host && <Collapsible>
          <CollapsibleTrigger>{key('mcp_local_switch')}</CollapsibleTrigger>
          <CollapsibleContent>
            <Stack gap={2}>
              <TypographyMuted>{key('mcp_local_help')}</TypographyMuted>
              <Label htmlFor="mcp-local-port">{key('mcp_local_port')}</Label>
              <Row gap={2} wrap>
                <Input id="mcp-local-port" inputMode="numeric" placeholder="17800" value={port}
                  disabled={busy} invalid={!validPort} onInput={(event: any) => setPort(event.currentTarget.value)} />
                <Button size="sm" variant="outline" disabled={busy || !validPort || localPort === host.local_port}
                  onClick={() => applyHost(host.enabled, localPort)}>{key('mcp_save_port')}</Button>
              </Row>
            </Stack>
          </CollapsibleContent>
        </Collapsible>}
      </Stack></CardContent>
    </Card>
    <Card size="sm">
      <CardHeader><CardTitle>{key('ngrok_title')}</CardTitle></CardHeader>
      <CardContent><Stack gap={3}>
        <TypographyMuted>{key('ngrok_help')}</TypographyMuted>
        {tunnel && <>
          <Row gap={2} align="center" wrap>
            <Badge variant={tunnel.running ? 'secondary' : 'outline'}>
              {key(tunnel.running ? 'ngrok_agent_running' : tunnel.enabled ? 'ngrok_configured_stopped' : 'ngrok_agent_stopped')}
            </Badge>
            {tunnel.enabled ? <>
              {host?.enabled && !tunnel.running && <Button size="sm" variant="primary" disabled={busy}
                onClick={retry}>{key('retry')}</Button>}
              <Button size="sm" variant="outline" disabled={busy}
                onClick={() => applyTunnel({ ...tunnelForm(tunnel), enabled: false }, true)}>{key('ngrok_stop')}</Button>
            </> : <Button size="sm" variant="primary" disabled={!host?.enabled || !form.public_url.trim() || busy}
              onClick={() => applyTunnel({ ...form, enabled: true })}>{key(tunnelDirty ? 'ngrok_save_and_start' : 'ngrok_start')}</Button>}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(async () => {
              setHost(await api<Host>('/integrations'));
              await readTunnel();
            })}>{t('mcp.refresh')}</Button>
          </Row>
          {!host?.enabled && <TypographyMuted>{key('ngrok_requires_mcp')}</TypographyMuted>}
          {tunnel.running && tunnel.mcp_url && address('mcp_public_url', tunnel.mcp_url)}
          {!tunnel.agent_found && <TypographyMuted>{key('ngrok_download')}</TypographyMuted>}
          <Collapsible defaultOpen={!tunnel.public_url || !tunnel.token_saved}>
            <CollapsibleTrigger>{key('ngrok_setup')}</CollapsibleTrigger>
            <CollapsibleContent><Stack gap={2}>
              <Label htmlFor="mcp-ngrok-domain">{key('ngrok_url')}</Label>
              <Input id="mcp-ngrok-domain" type="url" value={form.public_url} placeholder="https://your-domain.ngrok-free.dev"
                disabled={busy} onInput={(event: any) => setForm(old => ({ ...old, public_url: event.currentTarget.value }))} />
              <Label htmlFor="mcp-ngrok-token">{key('ngrok_token')}</Label>
              <Input id="mcp-ngrok-token" value={form.authtoken} type="password" autoComplete="new-password"
                placeholder={key(tunnel.token_saved ? 'ngrok_token_saved' : 'ngrok_token_placeholder')}
                disabled={busy} onInput={(event: any) => setForm(old => ({ ...old, authtoken: event.currentTarget.value }))} />
              <Label htmlFor="mcp-ngrok-path">{key('ngrok_executable')}</Label>
              <Input id="mcp-ngrok-path" value={form.binary_path} placeholder="C:\\Tools\\ngrok.exe"
                disabled={busy} onInput={(event: any) => setForm(old => ({ ...old, binary_path: event.currentTarget.value }))} />
              <Row gap={2} align="center" justify="between">
                <Label htmlFor="mcp-chatgpt-oauth">{key('chatgpt_oauth_enable')}</Label>
                <Switch id="mcp-chatgpt-oauth" checked={form.chatgpt_oauth} disabled={busy}
                  aria-label={key('chatgpt_oauth_enable')}
                  onCheckedChange={(chatgpt_oauth: boolean) => setForm(old => ({ ...old, chatgpt_oauth }))} />
              </Row>
              <TypographyMuted>{key(tunnel.enabled ? 'ngrok_save_running' : 'ngrok_save_stopped')}</TypographyMuted>
              <Row wrap><Button size="sm" variant="outline"
                disabled={busy || !tunnelDirty || (tunnel.enabled && !host?.enabled)}
                onClick={() => applyTunnel({ ...form, enabled: tunnel.enabled })}>{key('ngrok_apply')}</Button></Row>
            </Stack></CollapsibleContent>
          </Collapsible>
        </>}
      </Stack></CardContent>
    </Card>
    <Card size="sm">
      <CardHeader><CardTitle>{key('mcp_client_title')}</CardTitle></CardHeader>
      <CardContent><Stack gap={3}>
        {!host?.enabled && <TypographyMuted>{key('mcp_client_requires_mcp')}</TypographyMuted>}
        <TypographyMuted>{key('mcp_client_help')}</TypographyMuted>
        <Row wrap><Button size="sm" variant="outline" disabled={!host?.enabled || busy}
          onClick={issueToken}>{key('mcp_new_token')}</Button></Row>
        {token && <Stack gap={1}>
          <TypographyMuted>{key('mcp_token_help')}</TypographyMuted>
          <Input aria-label={key('mcp_token_label')} readOnly value={token} />
          <Row gap={2}>
            <Button size="sm" variant="outline" onClick={() => copy(token)}>{key('mcp_copy_token')}</Button>
            <Button size="sm" variant="ghost" onClick={() => setToken('')}>{key('mcp_hide_token')}</Button>
          </Row>
        </Stack>}
        {tunnel && <Stack gap={2}>
          <strong>{key('chatgpt_oauth_title')}</strong>
          <TypographyMuted>{key(canLinkChatgpt ? 'chatgpt_oauth_help'
            : tunnel.running ? 'chatgpt_oauth_unavailable' : 'chatgpt_oauth_tunnel_required')}</TypographyMuted>
          <Row wrap><Button size="sm" variant="outline" disabled={!canLinkChatgpt || busy}
            onClick={issueChatgptCode}>{key('chatgpt_oauth_generate')}</Button></Row>
          {canLinkChatgpt && chatgptCode && <Row gap={2} wrap>
            <Input aria-label={key('chatgpt_oauth_code')} readOnly value={chatgptCode} />
            <Button size="sm" variant="outline" onClick={() => copy(chatgptCode)}>{key('chatgpt_oauth_copy')}</Button>
          </Row>}
        </Stack>}
      </Stack></CardContent>
    </Card>
    <Collapsible>
      <CollapsibleTrigger>{key('mcp_external_aurora')}</CollapsibleTrigger>
      <CollapsibleContent><AuroraShare /></CollapsibleContent>
    </Collapsible>
  </Stack>;
}
