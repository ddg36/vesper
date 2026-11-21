// One private GitHub Release repository synchronizes Vesper and bundled Aurora.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';

type Ready = { version: string; file: string; sha256: string; size: number };
type Feed = { owner: string; repo: string; client_id: string };
type Status = { installed: string; os: string; arch: string; feed: Feed; connected: boolean; auth_source: 'none' | 'git' | 'vesper'; ready: Ready | null };
type Check = { installed: string; latest: string; available: boolean; package: { file: string; size: number } | null };
type Device = { user_code: string; verification_uri: string; expires_in: number; interval: number };
type Poll = { connected: boolean; pending: boolean; interval: number };
const formatBytes = (n: number) => n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;

export function AppSync() {
  const [status, setStatus] = useState<Status | null>(null);
  const [feed, setFeed] = useState<Feed>({ owner: '', repo: '', client_id: '' });
  const [found, setFound] = useState<Check | null>(null);
  const [ready, setReady] = useState<Ready | null>(null);
  const [device, setDevice] = useState<Device | null>(null);
  const [busy, setBusy] = useState<'save' | 'connect' | 'check' | 'prepare' | 'install' | ''>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const refresh = () => api<Status>('/app-sync').then(value => {
    setStatus(value);
    setReady(value.ready);
    return value;
  });
  const check = async () => {
    setBusy('check');
    setError('');
    try { setFound(await api<Check>('/app-sync/check', {}, 'POST')); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  };
  useEffect(() => {
    let alive = true;
    api<Status>('/app-sync').then(value => {
      if (!alive) return;
      setStatus(value);
      setFeed(value.feed);
      setReady(value.ready);
      if (value.connected && value.feed.owner && value.feed.repo) {
        api<Check>('/app-sync/check', {}, 'POST').then(
          next => { if (alive) setFound(next); },
          e => { if (alive) setError(errorText(e)); });
      }
    }, e => { if (alive) setError(errorText(e)); });
    return () => { alive = false; };
  }, []);
  // If Settings stays open while the app is in the background, refresh when
  // it becomes visible again. Throttle to avoid needless private GitHub calls.
  useEffect(() => {
    if (!status?.connected || !status.feed.owner || !status.feed.repo) return;
    let active = true;
    let checking = false;
    let lastCheck = Date.now();
    const onResume = async () => {
      if (document.visibilityState !== 'visible' || checking || Date.now() - lastCheck < 30 * 60_000) return;
      lastCheck = Date.now();
      checking = true;
      try {
        const release = await api<Check>('/app-sync/check', {}, 'POST');
        if (active) setFound(release);
      } catch (error) {
        if (active) setError(errorText(error));
      } finally { checking = false; }
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onResume);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onResume);
    };
  }, [status?.connected, status?.feed.owner, status?.feed.repo]);
  useEffect(() => {
    if (!device) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const response = await api<Poll>('/app-sync/github/poll', {}, 'POST');
        if (!alive) return;
        if (response.connected) {
          setDevice(null);
          await refresh();
          setNotice(t('app_sync.github_connected'));
          void check();
        } else {
          timer = setTimeout(poll, Math.max(5, response.interval) * 1000);
        }
      } catch (e) {
        if (alive) { setError(errorText(e)); setDevice(null); }
      }
    };
    timer = setTimeout(poll, Math.max(5, device.interval) * 1000);
    return () => { alive = false; clearTimeout(timer); };
  }, [device]);
  const save = async () => {
    setBusy('save'); setError(''); setNotice('');
    try {
      const next = await api<Status>('/app-sync', feed, 'PUT');
      setStatus(next); setFeed(next.feed); setReady(next.ready); setFound(null);
      setNotice(t('app_sync.saved'));
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  };
  const connect = async () => {
    setBusy('connect'); setError(''); setNotice('');
    try { setDevice(await api<Device>('/app-sync/github/start', {}, 'POST')); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  };
  const disconnect = async () => {
    setBusy('connect'); setError(''); setDevice(null); setFound(null);
    try {
      await api('/app-sync/github/disconnect', {}, 'POST');
      await refresh();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  };
  // One deliberate click stages a verified release and opens the native installer.
  // The installer owns application shutdown, replacement and restart.
  const update = async (staged: boolean) => {
    setBusy(staged ? 'install' : 'prepare'); setError(''); setNotice('');
    try {
      if (!staged) {
        const value = await api<Ready>('/app-sync/prepare', {}, 'POST');
        setReady(value);
      }
      setBusy('install');
      await api('/app-sync/install', {}, 'POST');
      setNotice(t('app_sync.installer_started'));
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(''); }
  };
  const changed = !status || feed.owner !== status.feed.owner || feed.repo !== status.feed.repo || feed.client_id !== status.feed.client_id;
  const pending = !!busy;
  return <Stack gap={3}>
    <Card size="sm"><CardContent><Row gap={2} wrap align="center">
      <Badge variant="outline">Vesper {status?.installed ?? '...'}</Badge>
      <TypographyMuted>{status ? `${status.os} · ${status.arch}` : ''}</TypographyMuted>
      <Badge variant={status?.connected ? 'green' : 'outline'}>{t(status?.connected ? 'app_sync.connected' : 'app_sync.disconnected')}</Badge>
      {status?.auth_source === 'git' && <TypographyMuted>{t('app_sync.git_existing_login')}</TypographyMuted>}
    </Row></CardContent></Card>
    <Card size="sm">
      <CardHeader><CardTitle>{t('app_sync.github_private')}</CardTitle></CardHeader>
      <CardContent><Stack gap={2}>
        <Row gap={2} wrap>
          <Stack grow gap={1}>
            <Label htmlFor="app-sync-owner">{t('app_sync.github_owner')}</Label>
            <Input id="app-sync-owner" value={feed.owner} disabled={pending} placeholder="owner"
              onInput={(e: any) => setFeed(v => ({ ...v, owner: e.currentTarget.value }))} />
          </Stack>
          <Stack grow gap={1}>
            <Label htmlFor="app-sync-repo">{t('app_sync.github_repo')}</Label>
            <Input id="app-sync-repo" value={feed.repo} disabled={pending} placeholder="vesper"
              onInput={(e: any) => setFeed(v => ({ ...v, repo: e.currentTarget.value }))} />
          </Stack>
        </Row>
        <Stack gap={1}>
          <Label htmlFor="app-sync-client">{t('app_sync.github_client_id')}</Label>
          <Input id="app-sync-client" value={feed.client_id} disabled={pending} placeholder="Ov23li..."
            onInput={(e: any) => setFeed(v => ({ ...v, client_id: e.currentTarget.value }))} />
        </Stack>
        <TypographyMuted>{t('app_sync.github_client_help')}</TypographyMuted>
        <Row gap={2} wrap>
          <Button size="sm" variant="outline" icon="save" disabled={!changed || pending} onClick={() => void save()}>{t('app_sync.save')}</Button>
          {!status?.connected
            ? <Button size="sm" icon="link" disabled={changed || pending || !status?.feed.client_id || !status?.feed.repo} onClick={() => void connect()}>{t('app_sync.github_connect')}</Button>
            : status?.auth_source === 'vesper' && <Button size="sm" variant="outline" disabled={pending} onClick={() => void disconnect()}>{t('app_sync.github_disconnect')}</Button>}
          <Button size="sm" variant="outline" icon="refresh" disabled={changed || pending || !status?.connected} onClick={() => void check()}>{t('app_sync.check')}</Button>
        </Row>
        {device && <Alert tone="ok"><Stack gap={2}>
          <strong>{t('app_sync.github_code')}: {device.user_code}</strong>
          <Button size="sm" onClick={() => window.open(device.verification_uri, '_blank', 'noopener,noreferrer')}>{t('app_sync.github_open')}</Button>
          <TypographyMuted>{t('app_sync.github_authorize')}</TypographyMuted>
        </Stack></Alert>}
      </Stack></CardContent>
    </Card>
    {found && <Card size="sm">
      <CardHeader><CardTitle>{t('app_sync.result')}</CardTitle></CardHeader>
      <CardContent><Stack gap={2}>
        <Row gap={2} align="center">
          <Badge variant={found.available ? 'blue' : 'outline'}>{found.latest}</Badge>
          <TypographyMuted>{t(found.available ? 'app_sync.available' : found.latest !== found.installed ? 'app_sync.unsupported' : 'app_sync.current')}</TypographyMuted>
        </Row>
        {found.available && found.package && <Row gap={2} wrap align="center">
          <TypographyMuted>{found.package.file} · {formatBytes(found.package.size)}</TypographyMuted>
          <Button size="sm" icon="download" disabled={pending || status?.os !== 'windows'}
            onClick={() => void update(ready?.version === found.latest)}>
            {t(ready?.version === found.latest ? 'app_sync.install' : 'app_sync.download_install')}
          </Button>
        </Row>}
      </Stack></CardContent>
    </Card>}
    {ready && !found?.available && <Card size="sm"><CardContent><Stack gap={2}>
      <TypographyMuted>{ready.file} · {formatBytes(ready.size)}</TypographyMuted>
      <Button size="sm" icon="play" disabled={pending || status?.os !== 'windows'} onClick={() => void update(true)}>{t('app_sync.install')}</Button>
    </Stack></CardContent></Card>}
    {busy && <TypographyMuted>{t('app_sync.working_' + busy)}</TypographyMuted>}
    {notice && <Alert tone="ok" onDismiss={() => setNotice('')}>{notice}</Alert>}
    {error && <Alert tone="err" onDismiss={() => setError('')}>{error}</Alert>}
  </Stack>;
}
