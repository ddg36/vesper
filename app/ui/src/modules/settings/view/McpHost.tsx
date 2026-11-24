import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { ApiError, api } from '../../../api';
import { onEvent } from '../../../events';
import { errorText, t } from '../../../i18n';
import type { PairCode } from '../scripts/devices';

type Host = {
  enabled: boolean;
  local_port: number | null;
  local_url: string | null;
  detail: string | null;
};
type Tunnel = {
  enabled: boolean;
  running: boolean;
  token_saved: boolean;
  chatgpt_oauth: boolean;
  public_url: string;
  mcp_url: string;
  binary_path: string;
};
type TunnelForm = Pick<Tunnel, 'public_url' | 'binary_path' | 'chatgpt_oauth'> & { authtoken: string };
const APP_LABELS = {
  codex: 'settings.integrations.mcp_codex',
  chatgpt: 'settings.integrations.mcp_chatgpt',
  grok: 'settings.integrations.mcp_grok',
  extension: 'settings.integrations.extension_path',
  vscode: 'devices.client_vscode',
  mobile: 'devices.client_mobile',
  mcp: 'settings.integrations.mcp_pairing_client',
  other: 'settings.integrations.mcp_other_app',
};
type LinkClient = keyof typeof APP_LABELS;
type ClientLink = { secret: string; expiresAt?: number };
type InputEvent = JSX.TargetedInputEvent<HTMLInputElement>;

const DEFAULT_PORT = 17800;
const key = (name: string, params?: Record<string, string>) => t('settings.integrations.' + name, params);
const tunnelForm = (value?: Tunnel): TunnelForm => ({
  public_url: value?.public_url ?? '',
  binary_path: value?.binary_path ?? '',
  chatgpt_oauth: value?.chatgpt_oauth ?? false,
  authtoken: '',
});

export function McpHost() {
  const [host, setHost] = useState<Host | null>(null);
  const [tunnel, setTunnel] = useState<Tunnel | null>(null);
  const [form, setForm] = useState<TunnelForm>(tunnelForm);
  const [port, setPort] = useState('');
  const [client, setClient] = useState<LinkClient | ''>('');
  const [link, setLink] = useState<ClientLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const localEnabled = !!(host?.enabled && host.local_port !== null);
  const localPort = port ? Number(port) : DEFAULT_PORT;
  const validPort = !port || (/^[0-9]{4,5}$/.test(port) && localPort >= 1024 && localPort <= 65535);
  const localUrl = host?.local_url || '';
  const publicUrl = tunnel?.running ? tunnel.mcp_url : '';
  const canConnect = !!(localUrl || publicUrl);
  const tunnelDirty = !!tunnel && (form.public_url !== tunnel.public_url
    || form.binary_path !== tunnel.binary_path || form.chatgpt_oauth !== tunnel.chatgpt_oauth
    || form.authtoken.trim() !== '');
  const canPublish = !!tunnel && !!form.public_url.trim() && (tunnel.token_saved || !!form.authtoken.trim())
    && (!tunnel.running || tunnelDirty);
  const oauth = client === 'chatgpt' || client === 'grok';
  const tokenClient = client === 'other';
  const readyToLink = oauth ? !!publicUrl : client === 'codex' || tokenClient ? canConnect : !!client;

  const report = (err: unknown) => setProblem(errorText(err instanceof ApiError ? err.code : String(err)));

  useEffect(() => {
    let mounted = true;
    const hostRequest = api<Host>('/integrations').then(current => {
      if (!mounted) return;
      setHost(current);
      setPort(current.local_port === null ? '' : String(current.local_port));
    }, error => { if (mounted) report(error); });
    const tunnelRequest = api<Tunnel>('/integrations/ngrok').then(current => {
      if (!mounted) return;
      setTunnel(current);
      setForm(tunnelForm(current));
    }, error => { if (mounted) report(error); });
    void Promise.all([hostRequest, tunnelRequest]).then(() => { if (mounted) setLoading(false); });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    if (!link?.expiresAt) return;
    const clear = () => setLink(current => current === link ? null : current);
    const expiry = setTimeout(clear, Math.max(0, link.expiresAt - Date.now()));
    const unsubscribe = onEvent(event => { if (event.type === 'devices_changed') clear(); });
    return () => { clearTimeout(expiry); unsubscribe(); };
  }, [link]);

  const act = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    setNotice('');
    try { await action(); } catch (error) { report(error); }
    finally { setBusy(false); }
  };

  const copy = async (value: string) => {
    setProblem('');
    setNotice('');
    try {
      await navigator.clipboard.writeText(value);
      setNotice(key('mcp_copied'));
    } catch {
      setProblem(key('mcp_copy_failed'));
    }
  };

  const applyLocal = (enabled: boolean, desiredPort: number | null) => act(async () => {
    setHost(await api<Host>('/integrations', { enabled, local_port: desiredPort }, 'PUT'));
    setLink(null);
    setTunnel(await api<Tunnel>('/integrations/ngrok'));
  });

  const toggleLocal = (on: boolean) => {
    if (!host || !tunnel) return;
    const keepPublishing = host.enabled && tunnel.enabled;
    void applyLocal(on || keepPublishing, on ? localPort : keepPublishing ? null : host.local_port);
  };

  const changePublishing = (on: boolean) => act(async () => {
    if (!tunnel) return;
    const value = await api<Tunnel>('/integrations/ngrok', {
      ...(on ? form : tunnelForm(tunnel)),
      enabled: on,
    }, 'PUT');
    setTunnel(value);
    if (on) setForm(tunnelForm(value));
    setLink(null);
    setHost(await api<Host>('/integrations'));
  });

  const retry = () => act(async () => {
    setHost(await api<Host>('/integrations/retry', {}));
    setTunnel(await api<Tunnel>('/integrations/ngrok'));
  });

  const refreshStatus = () => act(async () => {
    const [currentHost, currentTunnel] = await Promise.all([
      api<Host>('/integrations'),
      api<Tunnel>('/integrations/ngrok'),
    ]);
    if (!host || port === (host.local_port === null ? '' : String(host.local_port))) {
      setPort(currentHost.local_port === null ? '' : String(currentHost.local_port));
    }
    if (!tunnelDirty) setForm(tunnelForm(currentTunnel));
    setHost(currentHost);
    setTunnel(currentTunnel);
  });

  const connectApp = () => act(async () => {
    if (!client || !readyToLink || (tokenClient && link)) return;
    setLink(null);
    switch (client) {
      case 'codex':
        await api('/integrations/codex', {});
        setNotice(key('mcp_codex_connected'));
        break;
      case 'chatgpt':
      case 'grok': {
        const { code } = await api<{ code: string }>(client === 'grok' ? '/integrations/grok-link' : '/integrations/chatgpt-link', {});
        setLink({ secret: code });
        const current = await api<Tunnel>('/integrations/ngrok');
        setTunnel(current);
        setForm(old => ({ ...old, chatgpt_oauth: current.chatgpt_oauth }));
        break;
      }
      case 'other': {
        const { token } = await api<{ token: string }>('/integrations/mcp-token', {});
        setLink({ secret: token });
        break;
      }
      default: {
        const { code, expires_at } = await api<PairCode>('/pair/code', { client });
        setLink({ secret: code, expiresAt: expires_at });
      }
    }
  });

  const address = (label: string, url: string) => <Row align="center" wrap>
    <Stack grow minW={160}>
      <Input size="sm" aria-label={key(label)} value={url} readOnly />
    </Stack>
    <Button size="sm" variant="outline" aria-label={key(label + '_copy')} onClick={() => void copy(url)}>
      {key('mcp_copy_url')}
    </Button>
  </Row>;

  return <Stack gap={2}>
    {problem && <Alert tone="err" variant="inline" icon="warning" onDismiss={() => setProblem('')}>{problem}</Alert>}
    {notice && <TypographyMuted role="status">{notice}</TypographyMuted>}
    {host?.detail && <Row wrap>
      <Alert tone="warn" variant="inline" icon="warning">{errorText(host.detail)}</Alert>
      <Button size="sm" variant="outline" disabled={busy} onClick={retry}>{key('retry')}</Button>
    </Row>}
    <Card size="sm">
      <CardHeader><Row align="center" wrap>
        <CardTitle>{key('mcp_local_title')}</CardTitle>
        {host && <Badge variant={localUrl ? 'secondary' : 'outline'}>
          {key(localUrl ? 'mcp_listening' : localEnabled ? 'mcp_waiting_for_connection' : 'mcp_off')}
        </Badge>}
        <Spacer />
        <Switch id="mcp-local-enabled" checked={localEnabled} disabled={!host || !tunnel || busy || (!localEnabled && !validPort)}
          aria-label={key('mcp_enable')} onCheckedChange={toggleLocal} />
      </Row></CardHeader>
      {host && <CardContent><Stack gap={2}>
        {localUrl && address('mcp_local_url', localUrl)}
        <Collapsible>
          <CollapsibleTrigger>{key('mcp_local_switch')}</CollapsibleTrigger>
          <CollapsibleContent><Row as="form" align="end" wrap onSubmit={event => {
            event.preventDefault();
            if (localEnabled && validPort) void applyLocal(true, localPort);
          }}>
            <Stack gap={1} w={180}>
              <Label htmlFor="mcp-local-port">{key('mcp_local_port')}</Label>
              <Input id="mcp-local-port" size="sm" inputMode="numeric" placeholder={String(DEFAULT_PORT)}
                value={port} disabled={busy} invalid={!validPort}
                onInput={(event: InputEvent) => setPort(event.currentTarget.value)} />
            </Stack>
            {localEnabled && <Button type="submit" size="sm" variant="outline"
              disabled={busy || !validPort || localPort === host.local_port}>{key('mcp_save_port')}</Button>}
          </Row></CollapsibleContent>
        </Collapsible>
      </Stack></CardContent>}
    </Card>
    <Card size="sm">
      <CardHeader><Row align="center" wrap>
        <CardTitle>{key('ngrok_title')}</CardTitle>
        {tunnel && <Badge variant={tunnel.running ? 'secondary' : 'outline'}>
          {key(tunnel.running ? 'ngrok_agent_running'
            : tunnel.enabled ? 'ngrok_configured_stopped' : 'ngrok_agent_stopped')}
        </Badge>}
        <Spacer />
        <Button size="sm" variant="ghost" icon="refresh" iconOnly disabled={loading || busy}
          aria-label={key('mcp_refresh_status')} title={key('mcp_refresh_status')} onClick={refreshStatus} />
      </Row></CardHeader>
      {tunnel && <CardContent><Stack gap={2}>
        {publicUrl && address('mcp_public_url', publicUrl)}
        <Stack as="form" gap={2} onSubmit={event => {
          event.preventDefault();
          if (canPublish) void changePublishing(true);
        }}>
          <Row align="start" wrap>
            <Stack gap={1} grow minW={180}>
              <Label htmlFor="mcp-ngrok-domain">{key('ngrok_url')}</Label>
              <Input id="mcp-ngrok-domain" size="sm" autoComplete="off" spellCheck={false} value={form.public_url}
                placeholder="example.ngrok-free.dev" required disabled={busy}
                onInput={(event: InputEvent) => setForm({ ...form, public_url: event.currentTarget.value })} />
            </Stack>
            <Stack gap={1} grow minW={180}>
              <Label htmlFor="mcp-ngrok-token">{key('ngrok_token')}</Label>
              <Input id="mcp-ngrok-token" size="sm" type="password" autoComplete="new-password" value={form.authtoken}
                placeholder={key(tunnel.token_saved ? 'ngrok_token_saved' : 'ngrok_token_placeholder')}
                required={!tunnel.token_saved} disabled={busy}
                onInput={(event: InputEvent) => setForm({ ...form, authtoken: event.currentTarget.value })} />
            </Stack>
          </Row>
          <Row wrap>
            <Button type="submit" size="sm" variant="primary" disabled={busy || !canPublish}>
              {key(tunnel.running ? 'ngrok_apply' : 'ngrok_start')}
            </Button>
            {tunnel.enabled && <Button size="sm" variant="outline" disabled={busy}
              onClick={() => changePublishing(false)}>{key('ngrok_stop')}</Button>}
          </Row>
          <Collapsible>
            <CollapsibleTrigger>{key('ngrok_advanced')}</CollapsibleTrigger>
            <CollapsibleContent><Stack gap={1}>
              <Label htmlFor="mcp-ngrok-path">{key('ngrok_executable')}</Label>
              <Input id="mcp-ngrok-path" size="sm" value={form.binary_path} disabled={busy}
                onInput={(event: InputEvent) => setForm({ ...form, binary_path: event.currentTarget.value })} />
              <Row align="center" justify="between">
                <Label htmlFor="mcp-chatgpt-oauth">{key('chatgpt_oauth_enable')}</Label>
                <Switch id="mcp-chatgpt-oauth" checked={form.chatgpt_oauth} disabled={busy}
                  onCheckedChange={(chatgpt_oauth: boolean) => setForm({ ...form, chatgpt_oauth })} />
              </Row>
            </Stack></CollapsibleContent>
          </Collapsible>
        </Stack>
      </Stack></CardContent>}
    </Card>
    <Card size="sm">
      <CardHeader><CardTitle>{key('mcp_client_title')}</CardTitle></CardHeader>
      <CardContent><Stack gap={2}>
        <Row as="form" align="center" wrap onSubmit={event => { event.preventDefault(); void connectApp(); }}>
          <Stack gap={0} w={240}>
            <NativeSelect aria-label={key('mcp_app_select')} value={client} disabled={busy}
              onChange={event => {
                setClient(event.currentTarget.value as LinkClient | '');
                setLink(null);
                setNotice('');
                setProblem('');
              }}>
              <option value="" disabled>{key('mcp_app_select')}</option>
              {Object.entries(APP_LABELS).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
            </NativeSelect>
          </Stack>
          <Button type="submit" size="sm" variant="primary" disabled={!readyToLink || busy || (tokenClient && !!link)}>
            {key(link && !tokenClient ? 'mcp_new_code' : 'mcp_connect_action')}
          </Button>
        </Row>
        {link && readyToLink && <>
          <Row align="center" wrap>
            <Stack grow minW={160}>
              <Input size="sm" aria-label={key(tokenClient ? 'mcp_token_label' : 'chatgpt_oauth_code')}
                readOnly value={link.secret} />
            </Stack>
            <Button size="sm" variant="outline" onClick={() => void copy(link.secret)}>
              {key(tokenClient ? 'mcp_copy_token' : 'extension_copy')}
            </Button>
          </Row>
          <TypographyMuted>
            {key(client === 'grok' ? 'grok_oauth_help' : oauth ? 'chatgpt_oauth_help' : tokenClient ? 'mcp_token_help'
              : client === 'extension' ? 'extension_pair_help' : 'mcp_device_code_help')}
            {link.expiresAt && ' ' + t('devices.code_help', { time: new Date(link.expiresAt).toLocaleTimeString() })}
          </TypographyMuted>
        </>}
        {!!client && !loading && !readyToLink && <TypographyMuted>
          {key(oauth ? 'chatgpt_oauth_tunnel_required' : 'mcp_client_requires_mcp')}
        </TypographyMuted>}
      </Stack></CardContent>
    </Card>
    {loading && <TypographyMuted>{t('common.loading')}</TypographyMuted>}
  </Stack>;
}
