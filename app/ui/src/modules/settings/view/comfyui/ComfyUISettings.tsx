// ComfyUI's connection URL and optional launcher inspection are independent.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted, TypographyInlineCode } from '/ui/components/basics/typography/Typography.tsx';
import { FilesLauncherPicker } from '../../../files/view/FilesLauncherPicker.tsx';
import { localFiles, rootPlatform, type Root } from '../../../files/scripts/service';
import { api } from '/ui/src/api';
import { errorText, t } from '../../../../i18n';

type Mode = 'url' | 'managed';
type Location = 'local' | 'ssh';
interface LauncherInspection { status: 'recognized' | 'unverified'; version: string | null; main_py: string | null; detail: string; }

export function ComfyUISettings() {
  const [url, setUrl] = useState('');
  const [now, setNow] = useState('');
  const [mode, setMode] = useState<Mode>('url');
  const [loading, setLoading] = useState(true);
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
    api<{ comfyui_url: string }>('/comfyui/settings')
      .then(res => {
        setUrl(res.comfyui_url); setNow(res.comfyui_url);
      }, () => {})
      .finally(() => setLoading(false));
    return () => { inspectionRequest.current += 1; };
  }, []);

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
            ? previous : names.length === 1 ? names[0] : '');
      }, error => { if (active) setSshProfilesError(errorText(error?.code ?? error?.message ?? String(error))); })
      .finally(() => { if (active) setSshProfilesLoading(false); });
    return () => { active = false; };
  }, [mode, location]);

  const check = async () => {
    setChecking(true);
    setReachable(null);
    try {
      const result = await api<{ reachable: boolean }>('/comfyui/status');
      setReachable(result.reachable);
    } catch (error: any) { setSaid(errorText(error?.code ?? error?.message ?? String(error))); }
    finally { setChecking(false); }
  };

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

  const save = () => {
    setSaving(true);
    setSaid('');
    api<{ comfyui_url: string }>('/comfyui/settings', { key: 'comfyui_url', value: url.trim() }, 'POST')
      .then(res => {
        setNow(res.comfyui_url);
        setReachable(null);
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
              loading={checking} onClick={() => { void check(); }}>{t('comfyui.connection_check')}</Button>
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
        </Stack>
      </CardContent>
    </Card>}
    {pickerOpen && mode === 'managed' && location === 'local' && <FilesLauncherPicker roots={roots} initialRoot={rootId}
      onClose={() => setPickerOpen(false)}
      onChoose={(path, root, relative) => { setLauncher(path); setRootId(root.id); setLauncherRelative(relative); clearInspection(); }}/>}
  </Stack>;
}
