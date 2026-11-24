// ComfyUI's connection URL and optional launcher inspection are independent.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted, TypographyInlineCode } from '/ui/components/basics/typography/Typography.tsx';
import { FilesLauncherPicker } from '../../../files/view/FilesLauncherPicker.tsx';
import { localFiles, rootPlatform, type Root } from '../../../files/scripts/service';
import { api, ApiError } from '/ui/src/api';
import { errorText, t } from '../../../../i18n';
import { recallSession, rememberSession } from '../../../../place';

type Mode = 'url' | 'managed';
type Location = 'local' | 'ssh';
interface ManagedLauncher { ssh_profile: string; path: string; url: string; }
interface LauncherInspection { status: 'recognized' | 'unverified'; version: string | null; main_py: string | null; detail: string; }

interface SettingsDraft {
  baseline: string;
  url: string;
  mode: Mode;
  location: Location;
  sshSelection: string;
  sshManual: string;
  rootId: string;
  launcher: string;
  launcherRelative: string;
}
function validDraft(value: unknown): value is SettingsDraft {
  if (!value || typeof value !== 'object') return false;
  const draft = value as SettingsDraft;
  return ['url', 'managed'].includes(draft.mode) && ['local', 'ssh'].includes(draft.location)
    && [draft.baseline, draft.url, draft.sshSelection, draft.sshManual, draft.rootId, draft.launcher, draft.launcherRelative]
      .every(v => typeof v === 'string');
}
const draftBaseline = (url: string, saved: ManagedLauncher | null) => JSON.stringify([url, saved]);
const locationHashIsSettings = () => window.location.hash === '#settings';

export function ComfyUISettings() {
  const [draftKey, setDraftKey] = useState('');
  const [url, setUrl] = useState('');
  const [now, setNow] = useState('');
  const [mode, setMode] = useState<Mode>('url');
  const [loading, setLoading] = useState(true);
  const [savedLauncher, setSavedLauncher] = useState<ManagedLauncher | null>(null);
  const [launcherAvailable, setLauncherAvailable] = useState(false);
  const [launcherSaving, setLauncherSaving] = useState(false);
  const [launcherMessage, setLauncherMessage] = useState('');
  const [waking, setWaking] = useState(false);
  const [startingAt, setStartingAt] = useState<number | null>(null);
  const statusPending = useRef(false);
  const statusRevision = useRef(0);
  const [saving, setSaving] = useState(false);
  const [said, setSaid] = useState('');
  const [checking, setChecking] = useState(false);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [roots, setRoots] = useState<Root[]>([]);
  const [location, setLocation] = useState<Location>('local');
  const [sshProfiles, setSshProfiles] = useState<string[]>([]);
  const [sshSelection, setSshSelection] = useState('');
  const [sshManual, setSshManual] = useState('');
  const [sshProfilesError, setSshProfilesError] = useState('');
  const [sshProfilesLoading, setSshProfilesLoading] = useState(false);
  const sshTarget = sshSelection === '__manual__' || sshProfiles.length === 0
    ? sshManual.trim() : sshSelection;
  const [rootId, setRootId] = useState('');
  const [launcher, setLauncher] = useState('');
  const [launcherRelative, setLauncherRelative] = useState('');
  const [inspectingLauncher, setInspectingLauncher] = useState(false);
  const [launcherInspection, setLauncherInspection] = useState<LauncherInspection | null>(null);
  const [launcherInspectionError, setLauncherInspectionError] = useState('');
  const inspectionRequest = useRef(0);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [filesError, setFilesError] = useState('');
  const extension = launcher.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase() ?? '';
  const supportedExtensions = ['sh', 'desktop', 'bat', 'cmd', 'exe', 'appimage'];
  const localRoot = roots.find(root => root.id === rootId);
  const localPlatform = localRoot && rootPlatform(localRoot);
  const incompatiblePlatform = location === 'local' && (
    (localPlatform === 'windows' && ['sh', 'desktop', 'appimage'].includes(extension)) ||
    (localPlatform === 'linux' && ['bat', 'cmd', 'exe'].includes(extension))
  );
  // A matching extension is only a candidate. Metadata inspection never runs it.
  const launcherCandidate = !!launcher.trim() && supportedExtensions.includes(extension) && !incompatiblePlatform;

  const clearInspection = () => {
    inspectionRequest.current += 1;
    setInspectingLauncher(false);
    setLauncherInspection(null);
    setLauncherInspectionError('');
  };

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ user_id: number }>('/auth/me'),
      api<{ comfyui_url: string }>('/comfyui/settings'),
      api<{ launcher: ManagedLauncher | null }>('/comfyui/launcher').catch(error => {
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }),
    ]).then(([caller, res, managed]) => {
      if (!active) return;
      const key = 'settings.comfyui.draft.' + caller.user_id;
      const draft = recallSession<SettingsDraft | null>(key, null, validDraft);
      const saved = managed?.launcher ?? null;
      setLauncherAvailable(managed !== null);
      setNow(res.comfyui_url); setSavedLauncher(saved);
      const keep = draft?.baseline === draftBaseline(res.comfyui_url, saved) ? draft : null;
      setUrl(keep?.url ?? res.comfyui_url);
      setMode(keep?.mode ?? (saved ? 'managed' : 'url'));
      setLocation(keep?.location ?? (saved ? 'ssh' : 'local'));
      setLauncher(keep?.launcher ?? saved?.path ?? '');
      setSshSelection(keep?.sshSelection ?? saved?.ssh_profile ?? '');
      setSshManual(keep?.sshManual ?? saved?.ssh_profile ?? '');
      setRootId(keep?.rootId ?? '');
      setLauncherRelative(keep?.launcherRelative ?? '');
      setDraftKey(key);
    }, error => { if (active) setSaid(errorText(error?.code ?? String(error))); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; inspectionRequest.current += 1; };
  }, []);

  useEffect(() => {
    if (loading || !draftKey) return;
    const baseline = draftBaseline(now, savedLauncher);
    const dirty = url !== now || mode !== (savedLauncher ? 'managed' : 'url')
      || location !== (savedLauncher ? 'ssh' : 'local')
      || launcher !== (savedLauncher?.path ?? '') || launcherRelative !== ''
      || rootId !== '' || sshTarget !== (savedLauncher?.ssh_profile ?? '');
    rememberSession(draftKey, dirty ? {
      baseline, url, mode, location, sshSelection, sshManual, rootId, launcher, launcherRelative,
    } satisfies SettingsDraft : null);
  }, [draftKey, loading, now, savedLauncher, url, mode, location, sshSelection, sshManual, sshTarget, rootId, launcher, launcherRelative]);

  useEffect(() => {
    if (mode !== 'managed' || location !== 'local') return;
    let active = true;
    localFiles.getRoots().then(result => {
      if (!active) return;
      setRoots(result.roots || []);
      setRootId(existing => existing || result.roots?.find(item => item.online !== false)?.id || '');
    }, reason => { if (active) setFilesError(errorText(reason?.code ?? String(reason))); });
    return () => { active = false; };
  }, [mode, location]);

  useEffect(() => {
    if (mode !== 'managed' || location !== 'ssh') return;
    let active = true;
    setSshProfilesLoading(true);
    setSshProfilesError('');
    api<{ profiles: string[] }>('/comfyui/ssh-profiles')
      .then(result => {
        if (!active) return;
        const names = result.profiles || [];
        setSshProfiles(names);
        setSshSelection(previous =>
          previous && (previous === '__manual__' || names.includes(previous))
            ? previous : previous ? '__manual__' : names.length === 1 ? names[0] : '');
      }, error => { if (active) setSshProfilesError(errorText(error?.code ?? error?.message ?? String(error))); })
      .finally(() => { if (active) setSshProfilesLoading(false); });
    return () => { active = false; };
  }, [mode, location]);

  const check = async (manual = false) => {
    if (statusPending.current) return;
    statusPending.current = true;
    const revision = statusRevision.current;
    if (manual) setChecking(true);
    try {
      const result = await api<{ reachable: boolean; url: string }>('/comfyui/status');
      if (revision !== statusRevision.current || result.url !== now) return;
      setReachable(result.reachable);
      if (result.reachable) setStartingAt(null);
      else setStartingAt(previous => previous && Date.now() - previous < 120_000 ? previous : null);
    } catch (error: any) {
      if (revision !== statusRevision.current) return;
      setReachable(null);
      if (manual) setSaid(errorText(error?.code ?? error?.message ?? String(error)));
    } finally {
      statusPending.current = false;
      if (manual) setChecking(false);
    }
  };

  useEffect(() => {
    if (loading || !now) return;
    const poll = () => {
      if (!document.hidden && locationHashIsSettings()) void check();
    };
    poll();
    const timer = window.setInterval(poll, 5000);
    document.addEventListener('visibilitychange', poll);
    window.addEventListener('vesper:tab', poll);
    return () => {
      statusRevision.current += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
      window.removeEventListener('vesper:tab', poll);
    };
  }, [loading, now]);

  const inspectLauncher = async () => {
    if (!launcherCandidate) return;
    if (location === 'local' && (!rootId || !launcherRelative)) return;
    if (location === 'ssh' && !sshTarget) return;
    clearInspection();
    const requestId = inspectionRequest.current;
    setInspectingLauncher(true);
    try {
      const request = location === 'local'
        ? { root: rootId, path: launcherRelative }
        : { ssh_profile: sshTarget, path: launcher.trim() };
      const result = await api<LauncherInspection>('/comfyui/inspect-launcher', request, 'POST');
      if (inspectionRequest.current === requestId) setLauncherInspection(result);
    } catch (error: any) {
      if (inspectionRequest.current === requestId) {
        setLauncherInspectionError(errorText(error?.code ?? error?.message ?? String(error)));
      }
    } finally {
      if (inspectionRequest.current === requestId) setInspectingLauncher(false);
    }
  };

  const saveLauncher = async (config: ManagedLauncher | null) => {
    setLauncherSaving(true); setLauncherMessage('');
    try {
      const result = await api<{ launcher: ManagedLauncher | null }>('/comfyui/launcher', { launcher: config }, 'POST');
      setSavedLauncher(result.launcher);
      if (!config) {
        setMode('url'); setLocation('local'); setLauncher(''); setLauncherRelative('');
        setRootId(''); setSshSelection(''); setSshManual(''); clearInspection();
      }
      setLauncherMessage(t(config ? 'comfyui.launcher_saved' : 'comfyui.launcher_removed'));
    } catch (error: any) {
      setLauncherMessage(errorText(error?.code ?? error?.message ?? String(error)));
    } finally { setLauncherSaving(false); }
  };

  const wake = async () => {
    setWaking(true); setLauncherMessage('');
    try {
      const result = await api<{ already_running?: boolean }>('/comfyui/control', { action: 'start' }, 'POST');
      setLauncherMessage(t(result.already_running ? 'comfyui.control.already_running' : 'comfyui.control.sent_start'));
      if (!result.already_running) setStartingAt(Date.now());
      void check();
    } catch (error: any) {
      setStartingAt(null);
      setLauncherMessage(errorText(error?.code ?? error?.message ?? String(error)));
    } finally { setWaking(false); }
  };

  const save = () => {
    setSaving(true);
    setSaid('');
    api<{ comfyui_url: string }>('/comfyui/settings', { key: 'comfyui_url', value: url.trim() }, 'POST')
      .then(res => {
        setNow(res.comfyui_url);
        setReachable(null);
        setStartingAt(null);
        setSaid(t('comfyui.saved'));
        window.dispatchEvent(new Event('vesper:comfyui-settings-updated'));
      }, (error: any) => setSaid(errorText(error?.code ?? error?.message ?? String(error))))
      .finally(() => setSaving(false));
  };

  if (loading) return <Spinner size={14} />;

  return <Stack gap={3}>
    <Card>
      <CardHeader><CardTitle>{t('comfyui.connection_mode')}</CardTitle></CardHeader>
      <CardContent>
        <Stack gap={2}>
          <NativeSelect aria-label={t('comfyui.connection_mode')} value={mode}
            onChange={event => {
              setMode(event.currentTarget.value === 'managed' ? 'managed' : 'url');
              setPickerOpen(false);
              clearInspection();
            }}>
            <option value="url">{t('comfyui.connection_url_only')}</option>
            <option value="managed">{t('comfyui.connection_managed')}</option>
          </NativeSelect>
          <TypographyMuted>{t(mode === 'url' ? 'comfyui.url_only_hint' : 'comfyui.managed_hint')}</TypographyMuted>
        </Stack>
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>{t('comfyui.url')}</CardTitle></CardHeader>
      <CardContent>
        <Stack gap={2}>
          <TypographyMuted>{t('comfyui.url_help')}</TypographyMuted>
          <Row gap={2} align="end" wrap>
            <Input value={url} aria-label={t('comfyui.url')} placeholder="http://127.0.0.1:8188"
              onInput={(event: Event) => setUrl((event.currentTarget as HTMLInputElement).value)} />
            <Button size="sm" onClick={save} loading={saving}>{t('comfyui.save')}</Button>
            <Button size="sm" variant="outline" icon="refresh" disabled={now !== url.trim() || saving}
              loading={checking} onClick={() => { void check(true); }}>{t('comfyui.connection_check')}</Button>
          </Row>
          {said && <TypographyMuted>{said}</TypographyMuted>}
          {reachable !== null && <Alert tone={reachable ? 'ok' : 'warn'} icon={reachable ? 'check' : 'warning'}>
            {t(reachable ? 'comfyui.connection_online' : 'comfyui.connection_offline')}
          </Alert>}
          <TypographyMuted>{t('comfyui.url_now', { url: '' })}<TypographyInlineCode>{now}</TypographyInlineCode></TypographyMuted>
        </Stack>
      </CardContent>
    </Card>
    {mode === 'managed' && <Card>
      <CardHeader><CardTitle>{t('comfyui.managed_location')}</CardTitle></CardHeader>
      <CardContent>
        <Stack gap={2}>
          <TypographyMuted>{t('comfyui.managed_location_help')}</TypographyMuted>
          <NativeSelect value={location} aria-label={t('comfyui.managed_location')}
            onChange={event => {
              setLocation(event.currentTarget.value === 'ssh' ? 'ssh' : 'local');
              setLauncher('');
              setLauncherRelative('');
              setPickerOpen(false);
              clearInspection();
            }}>
            <option value="local">{t('comfyui.managed_this_computer')}</option>
            <option value="ssh">{t('comfyui.managed_ssh_computer')}</option>
          </NativeSelect>
          {location === 'local' ? <Stack gap={2}>
            <TypographyMuted>{t('comfyui.launcher_hint')}</TypographyMuted>
            <Row gap={2} wrap>
              <Input readOnly value={launcher} aria-label={t('comfyui.launcher_file')}
                placeholder={t('comfyui.launcher_pick')} />
              <Button variant="outline" icon="folder"
                disabled={!roots.some(root => root.id === rootId && root.online !== false)}
                onClick={() => setPickerOpen(true)}>{t('comfyui.launcher_browse')}</Button>
            </Row>
            {filesError && <Alert tone="warn" icon="warning">{filesError}</Alert>}
          </Stack> : <Stack gap={2}>
            <TypographyMuted>{t('comfyui.managed_ssh_help')}</TypographyMuted>
            <TypographyMuted>{t('comfyui.ssh_profiles_label')}</TypographyMuted>
            {sshProfilesLoading && <Spinner size={14} />}
            {sshProfiles.length > 0 && <NativeSelect value={sshSelection}
              aria-label={t('comfyui.ssh_profiles_label')}
              onChange={event => { setSshSelection(event.currentTarget.value); clearInspection(); }}>
              <option value="">{t('comfyui.ssh_choose_profile')}</option>
              {sshProfiles.map(name => <option key={name} value={name}>{name}</option>)}
              <option value="__manual__">{t('comfyui.ssh_enter_manually')}</option>
            </NativeSelect>}
            {(sshSelection === '__manual__' || sshProfiles.length === 0) && <Input
              value={sshManual} aria-label={t('comfyui.ssh_target')}
              placeholder="user@comfy-host"
              onInput={(event: Event) => { setSshManual((event.currentTarget as HTMLInputElement).value); clearInspection(); }} />}
            {sshProfilesError && <Alert tone="warn" icon="warning">{sshProfilesError}</Alert>}
            <TypographyMuted>{t('comfyui.launcher_hint')}</TypographyMuted>
            <Row gap={2} wrap>
              <Input value={launcher} aria-label={t('comfyui.launcher_file')}
                placeholder="/home/user/ComfyUI/start.sh"
                onInput={(event: Event) => { setLauncher((event.currentTarget as HTMLInputElement).value); clearInspection(); }} />
            </Row>
          </Stack>}
          <Row gap={2} align="center" wrap>
            <Button variant="outline" icon="search" loading={inspectingLauncher}
              disabled={!launcherCandidate || (location === 'local' ? !rootId || !launcherRelative : sshProfilesLoading || !sshTarget)}
              onClick={() => { void inspectLauncher(); }}>{t('comfyui.inspect_launcher')}</Button>
            <TypographyMuted>{t('comfyui.inspect_no_execution')}</TypographyMuted>
          </Row>
          {launcherInspection && <Alert tone={launcherInspection.status === 'recognized' ? 'ok' : 'warn'}
            icon={launcherInspection.status === 'recognized' ? 'check' : 'warning'}>
            {launcherInspection.status === 'recognized'
              ? t('comfyui.inspect_recognized', { version: launcherInspection.version || '?' })
              : t(launcherInspection.detail === 'remote_linux_script_only' ? 'comfyui.inspect_remote_windows_pending' : 'comfyui.inspect_unverified')}
            {launcherInspection.main_py && <TypographyInlineCode>{launcherInspection.main_py}</TypographyInlineCode>}
          </Alert>}
          {launcherInspectionError && <Alert tone="err" icon="warning">{launcherInspectionError}</Alert>}
          {location === 'local' && <TypographyMuted>{t('comfyui.launcher_local_inspection_only')}</TypographyMuted>}
          {!launcherAvailable && <Alert tone="warn" icon="warning">{t('comfyui.launcher_backend_pending')}</Alert>}
          {location === 'ssh' && <Row gap={2} wrap>
            <Button size="sm" loading={launcherSaving}
              disabled={!launcherAvailable || launcherSaving || launcherInspection?.status !== 'recognized' || extension !== 'sh' || now !== url.trim() || !sshTarget}
              onClick={() => void saveLauncher({ ssh_profile: sshTarget, path: launcher.trim(), url: now })}>
              {t('comfyui.launcher_save')}
            </Button>
          </Row>}
        </Stack>
      </CardContent>
    </Card>}
    {savedLauncher && <Card>
      <CardHeader><CardTitle>{t('comfyui.launcher_saved_title')}</CardTitle></CardHeader>
      <CardContent>
        <Stack gap={2}>
          <TypographyInlineCode>{savedLauncher.ssh_profile}: {savedLauncher.path}</TypographyInlineCode>
          <TypographyMuted>{savedLauncher.url}</TypographyMuted>
          {savedLauncher.url !== now && <Alert tone="warn" icon="warning">{t('error.comfyui.launcher_url_changed')}</Alert>}
          <Row gap={2} wrap>
            {reachable === true && savedLauncher.url === now
              ? <Badge variant="green">{t('comfyui.control.status_running')}</Badge>
              : <Button size="sm" icon="power" loading={waking}
                  disabled={waking || startingAt !== null || launcherSaving || savedLauncher.url !== now || reachable !== false}
                  onClick={() => void wake()}>{t(startingAt !== null || waking ? 'comfyui.control.status_starting' : 'comfyui.launcher_wake')}</Button>}
            <Button size="sm" variant="outline" disabled={launcherSaving || waking}
              onClick={() => void saveLauncher(null)}>{t('comfyui.launcher_remove')}</Button>
          </Row>
        </Stack>
      </CardContent>
    </Card>}
    {launcherMessage && <TypographyMuted>{launcherMessage}</TypographyMuted>}
    {pickerOpen && mode === 'managed' && location === 'local' && <FilesLauncherPicker roots={roots} initialRoot={rootId}
      onClose={() => setPickerOpen(false)}
      onChoose={(path, root, relative) => { setLauncher(path); setRootId(root.id); setLauncherRelative(relative); clearInspection(); }}/>}
  </Stack>;
}
