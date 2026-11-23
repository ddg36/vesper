// Live Vesper UI served from the local backend and framed by the extension.
// Browser capabilities are delegated to Chromium, never implemented in Vesper.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Row, Stack, Spacer } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api, ApiError } from '../api';
import { errorText, setLocale, t } from '../i18n';
import { extensionRequest } from './extension-bridge';
import { Scratchpad } from '../modules/scratchpad/view/Scratchpad';
import './browser-shell.css';

interface TabInfo { id: number; title: string; url: string; active: boolean }
interface DownloadInfo { id: number | string; name: string; status: string; source: 'local' | 'remote'; downloaded?: number; total?: number; error?: string }
type Section = 'notes' | 'tabs' | 'capture' | 'downloads' | 'bold';
const sections: { key: Section; icon: string; label: string }[] = [
  { key: 'notes', icon: 'note', label: 'browser_ext.notes' },
  { key: 'tabs', icon: 'viewports', label: 'browser_ext.tabs' },
  { key: 'capture', icon: 'camera', label: 'browser_ext.capture' },
  { key: 'downloads', icon: 'download', label: 'browser_ext.downloads' },
  { key: 'bold', icon: 'palette', label: 'browser_ext.bold' },
];

export function BrowserShell() {
  const [section, setSection] = useState<Section>('notes');
  const [auth, setAuth] = useState<'loading' | 'ready' | 'unpaired' | 'error'>('loading');
  const [message, setMessage] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [tabs, setTabs] = useState<TabInfo[]>([]);
  const [downloads, setDownloads] = useState<DownloadInfo[]>([]);
  const [downloadDevice, setDownloadDevice] = useState<'local' | 'remote'>('local');
  const [downloadUrl, setDownloadUrl] = useState('');
  const [remoteError, setRemoteError] = useState('');
  const [captureMode, setCaptureMode] = useState<'web' | 'youtube'>('web');
  const [youtubeType, setYoutubeType] = useState('withoutTimestamps');
  const [selected, setSelected] = useState<number | null>(null);
  const [capture, setCapture] = useState('');
  const [bold, setBold] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const verify = () => api<{ locale: string }>('/auth/me')
    .then(data => { setLocale(data.locale); setAuth('ready'); setMessage(''); }, error => {
      setAuth(error instanceof ApiError && (error.status === 401 || error.code === 'vesper.not_paired') ? 'unpaired' : 'error');
      setMessage(errorText(error));
    });
  useEffect(() => { void verify(); }, []);
  const run = async <T,>(action: string, payload: Record<string, unknown> = {}) => {
    setBusy(true); setMessage('');
    try { return await extensionRequest<T>(action, payload); }
    catch (error) { setMessage(errorText(error)); return null; }
    finally { setBusy(false); }
  };
  const refreshTabs = () => run<TabInfo[]>('tabs.list').then(list => {
    if (list) { setTabs(list); setSelected(old => list.some(t => t.id === old) ? old : list.find(t => t.active)?.id ?? list[0]?.id ?? null); }
  });
  useEffect(() => {
    if (section === 'tabs' || section === 'capture') void refreshTabs();
    if (section === 'downloads') void refreshDownloads();
    if (section === 'bold') void run<{ enabled: boolean }>('bold.get').then(result => { if (result) setBold(result.enabled); });
  }, [section]);
  const pair = async () => {
    const result = await run<{ paired: boolean }>('pair', { code: pairCode.trim() });
    if (result?.paired) { setPairCode(''); void verify(); }
  };
  const takeCapture = async () => {
    if (!selected) return;
    if (captureMode === 'youtube') {
      const result = await run<{ content: string }>('capture.youtube', { tabId: selected, extractionType: youtubeType });
      if (result) setCapture(result.content);
    } else {
      const result = await run<{ titulo?: string; url?: string; contenido?: string; seleccion?: string }>('capture.page', { tabId: selected });
      if (result) setCapture(`# ${result.titulo || ''}\n${result.url || ''}\n\n${result.contenido || ''}${result.seleccion ? '\n\n---\n' + result.seleccion : ''}`);
    }
  };
  const switchBold = async () => {
    const result = await run<{ enabled: boolean }>('bold.set', { enabled: !bold });
    if (result) setBold(result.enabled);
  };
  const refreshDownloads = () => {
    if (downloadDevice === 'remote') {
      void run<{ jobs: DownloadInfo[]; error: string }>('downloads.remote').then(result => {
        if (result) { setDownloads(result.jobs); setRemoteError(result.error); }
      });
    } else {
      void run<DownloadInfo[]>('downloads.list').then(result => {
        if (result) { setDownloads(result.map(job => ({ ...job, source: 'local' }))); setRemoteError(''); }
      });
    }
  };
  useEffect(() => { if (section === 'downloads') refreshDownloads(); }, [downloadDevice]);
  const addDownload = async () => {
    if (!downloadUrl.trim()) return;
    const result = await run<{ ok: boolean }>('downloads.add-local', { url: downloadUrl.trim() });
    if (result?.ok) { setDownloadUrl(''); refreshDownloads(); }
  };
  const controlDownload = async (job: DownloadInfo, operation: string) => {
    if ((operation === 'cancel' || operation === 'delete') && !window.confirm(
      operation === 'cancel' ? t('browser_ext.confirm_cancel') : t('browser_ext.confirm_remove'))) return;
    const result = await run<{ ok: boolean }>('downloads.action', { source: job.source, jobId: job.id, operation });
    if (result?.ok) refreshDownloads();
  };
  const refreshSection = () => {
    if (section === 'notes') { void verify(); return; }
    if (section === 'tabs' || section === 'capture') { void refreshTabs(); return; }
    if (section === 'downloads') {
      refreshDownloads();
    } else if (section === 'bold') {
      void run<{ enabled: boolean }>('bold.get').then(result => { if (result) setBold(result.enabled); });
    }
  };
  return <Stack className="vesper-live-browser-shell" h="fill" gap={0}>
    <Row as="nav" className="vesper-live-browser-nav" gap={1} align="center">
      {sections.map(item => <Button key={item.key} icon={item.icon} iconOnly size="sm" variant={section === item.key ? 'secondary' : 'ghost'}
        title={t(item.label)} aria-label={t(item.label)} aria-pressed={section === item.key} onClick={() => setSection(item.key)} />)}
      <Spacer />
      <Button icon="refresh" iconOnly variant="ghost" size="sm" title={t('browser_ext.refresh')} aria-label={t('browser_ext.refresh')} onClick={refreshSection} />
    </Row>
    {message && <TypographyMuted role="status" className="vesper-live-browser-error">{message}</TypographyMuted>}
    <Stack className="vesper-live-browser-body" grow gap={2} overflow="scroll-y">
      {section === 'notes' ? auth === 'ready' ? <Scratchpad /> :
        <Stack gap={2} className="vesper-live-browser-pair">
          {auth === 'loading' ? <Spinner /> : <TypographyMuted>{auth === 'unpaired' ? t('browser_ext.unpaired') : message}</TypographyMuted>}
          {auth === 'unpaired' && <Row gap={2}>
            <Input aria-label={t('browser_ext.code')} placeholder={t('browser_ext.code_placeholder')} value={pairCode}
              onInput={e => setPairCode((e.target as HTMLInputElement).value)} />
            <Button disabled={busy || !pairCode.trim()} onClick={() => void pair()}>{t('browser_ext.connect')}</Button>
          </Row>}
          {auth === 'error' && <Button variant="outline" onClick={() => void verify()}>{t('browser_ext.retry')}</Button>}
        </Stack> : null}
      {section === 'tabs' && <Stack gap={1}>
        {tabs.map(tab => <Button key={tab.id} variant={tab.active ? 'secondary' : 'ghost'}
          className="vesper-live-browser-row" title={tab.url} onClick={() => void run('tabs.activate', { tabId: tab.id })}>
          {tab.title || tab.url}
        </Button>)}
        {!tabs.length && !busy && <TypographyMuted>{t('browser_ext.no_tabs')}</TypographyMuted>}
      </Stack>}
      {section === 'capture' && <Stack gap={2}>
        <Row gap={1}>
          <Button icon="globe" iconOnly size="sm" title={t('browser_ext.web')} aria-label={t('browser_ext.web')}
            variant={captureMode === 'web' ? 'secondary' : 'ghost'} onClick={() => { setCaptureMode('web'); setCapture(''); }} />
          <Button icon="play" iconOnly size="sm" title={t('browser_ext.youtube')} aria-label={t('browser_ext.youtube')}
            variant={captureMode === 'youtube' ? 'secondary' : 'ghost'} onClick={() => { setCaptureMode('youtube'); setCapture(''); }} />
        </Row>
        <NativeSelect aria-label={t('browser_ext.select_tab')} className="vesper-live-browser-select" value={selected ?? ''}
          onChange={e => setSelected(Number((e.target as HTMLSelectElement).value))}>
          {tabs.map(tab => <option key={tab.id} value={tab.id}>{tab.title || tab.url}</option>)}
        </NativeSelect>
        {captureMode === 'youtube' && <NativeSelect aria-label={t('browser_ext.extraction')} value={youtubeType}
          onChange={e => setYoutubeType((e.target as HTMLSelectElement).value)}>
          <option value="withoutTimestamps">{t('browser_ext.transcript')}</option>
          <option value="withTimestamps">{t('browser_ext.timestamps')}</option>
          <option value="markdown">{t('browser_ext.markdown')}</option>
          <option value="pageNoTranscript">{t('browser_ext.video_meta')}</option>
          <option value="commentsOnly">{t('browser_ext.comments')}</option>
          <option value="fullPage">{t('browser_ext.full_page')}</option>
        </NativeSelect>}
        <Button icon="camera" disabled={busy || selected === null} onClick={() => void takeCapture()}>
          {captureMode === 'youtube' ? t('browser_ext.extract_action') : t('browser_ext.capture_action')}
        </Button>
        {capture && <>
          <Textarea className="vesper-live-browser-capture" aria-label={t('browser_ext.capture_result')} readOnly value={capture} />
          <Button variant="ghost" icon="copy" onClick={() => void navigator.clipboard.writeText(capture)}>{t('browser_ext.copy')}</Button>
        </>}
      </Stack>}
      {section === 'downloads' && <Stack gap={2}>
        <Row gap={1}>
          <Button icon="viewports" iconOnly size="sm" title={t('browser_ext.local_downloads')} aria-label={t('browser_ext.local_downloads')}
            variant={downloadDevice === 'local' ? 'secondary' : 'ghost'} onClick={() => setDownloadDevice('local')} />
          <Button icon="folder" iconOnly size="sm" title={t('browser_ext.ssh')} aria-label={t('browser_ext.ssh')}
            variant={downloadDevice === 'remote' ? 'secondary' : 'ghost'} onClick={() => setDownloadDevice('remote')} />
        </Row>
        {downloadDevice === 'local' && <Row gap={1}>
          <Input aria-label={t('browser_ext.download_url')} placeholder="https://…" value={downloadUrl}
            onInput={e => setDownloadUrl((e.target as HTMLInputElement).value)} />
          <Button icon="download" iconOnly size="sm" title={t('browser_ext.download')} aria-label={t('browser_ext.download')}
            disabled={busy || !downloadUrl.trim()} onClick={() => void addDownload()} />
        </Row>}
        {remoteError && <TypographyMuted role="status" className="vesper-live-browser-error">SSH: {remoteError}</TypographyMuted>}
        {downloads.map(job => <Stack key={`${job.source}:${job.id}`} className="vesper-live-browser-download-row" gap={1}>
          <Row className="vesper-live-browser-row" gap={2}>
            <span className="vesper-live-browser-truncate" title={job.name}>{job.name}</span><Spacer />
            <TypographyMuted>{job.status}</TypographyMuted>
          </Row>
          <Row gap={1} align="center">
            {job.total && <TypographyMuted>{Math.round(100 * (job.downloaded || 0) / job.total)}%</TypographyMuted>}
            <Spacer />
            {['queued','downloading','retrying'].includes(job.status) && <Button icon="pause" iconOnly size="sm" variant="ghost"
              title={t('browser_ext.pause')} aria-label={t('browser_ext.pause')} onClick={() => void controlDownload(job, 'pause')} />}
            {job.status === 'paused' && <Button icon="play" iconOnly size="sm" variant="ghost"
              title={t('browser_ext.resume')} aria-label={t('browser_ext.resume')} onClick={() => void controlDownload(job, 'resume')} />}
            {['failed','canceled'].includes(job.status) && job.source === 'remote' && <Button icon="refresh" iconOnly size="sm" variant="ghost"
              title={t('browser_ext.retry')} aria-label={t('browser_ext.retry')} onClick={() => void controlDownload(job, 'retry')} />}
            {['queued','downloading','paused','retrying'].includes(job.status) && <Button icon="close" iconOnly size="sm" variant="ghost"
              title={t('browser_ext.cancel')} aria-label={t('browser_ext.cancel')} onClick={() => void controlDownload(job, 'cancel')} />}
            {!['queued','downloading','paused','retrying'].includes(job.status) && <Button icon="trash" iconOnly size="sm" variant="ghost"
              title={t('browser_ext.remove')} aria-label={t('browser_ext.remove')} onClick={() => void controlDownload(job, 'delete')} />}
          </Row>
        </Stack>)}
        {!downloads.length && !busy && <TypographyMuted>{t('browser_ext.no_downloads')}</TypographyMuted>}
      </Stack>}
      {section === 'bold' && <Row align="center" gap={2} className="vesper-live-browser-pair">
        <Button icon="palette" variant={bold ? 'secondary' : 'outline'} disabled={busy || bold === null}
          aria-pressed={Boolean(bold)} onClick={() => void switchBold()}>
          {bold ? t('browser_ext.bold_on') : t('browser_ext.bold_off')}
        </Button>
      </Row>}
    </Stack>
  </Stack>;
}
