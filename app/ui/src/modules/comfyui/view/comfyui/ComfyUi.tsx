// ComfyUI tab: vesper does not install ComfyUI. When it runs on this machine
// its own node editor is shown here (another origin: it cannot reach vesper);
// agents drive it with the comfyui.* tools. vesper's bridge (a custom node
// vesper puts in ComfyUI's folder) opens a workflow on its canvas and gives the
// one there back, by messages between the two pages only.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { useActive } from '../../../../activity';
import { api } from '../../../../api';
import { onNavigate, takeLink, type Link } from '../../../../navigate';
import { Prompts } from '../prompts/Prompts';
import { AtelierStudio } from '../atelier/AtelierStudio';
import type { StudioMedium } from '../shared/StudioMediaSwitch.tsx';
import { MusicAudio } from '../music/MusicAudio';
import { MODES } from '../../../ai-chat/scripts/characters/imagine.ts';
import { errorText, t } from '../../../../i18n';
import './comfyui.css';

interface Status { url: string; reachable: boolean; system: { comfyui_version?: string } | null }
type ComfyPowerState = 'checking' | 'running' | 'stopped' | 'starting' | 'restarting' | 'stopping';
interface Bridge { installed: boolean; loaded: boolean; local: boolean }
interface Message { vesper: 1; id?: string; type: string; workflow?: Record<string, unknown>; error?: string; ready?: boolean }
export interface Opening { workflow: unknown; name: string; mode?: string; at: number }
/** The kinds of chat picture a workflow can be kept for ('' : all of them). */
const KINDS = ['', 'auto', ...MODES, 'studio', 'edit'];
const kindName = (k: string) => (k === '' ? t('comfyui.for_all') : k === 'studio' ? t('studio.open') : k === 'auto' ? t('pics.kind_auto') : t(`pics.mode_${k}`));

function Engine({ opening }: { opening: Opening | null }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [bridge, setBridge] = useState<Bridge | null>(null);
  const [note, setNote] = useState('');
  const [kind, setKind] = useState('');
  // The kinds of chat picture with a workflow of their own, seen in the bar (taken again after a save).
  const [own, setOwn] = useState<string[]>([]);
  const ownKinds = () => api<any>('/ai-chat/roleplay').then(s => setOwn(Object.keys(s.images?.workflows ?? {}).filter(k => String(s.images.workflows[k] ?? '').trim())), () => {});
  useEffect(() => { ownKinds(); }, []);
  const [busy, setBusy] = useState(false);
  const [frameKey, setFrameKey] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const waiting = useRef(new Map<string, (m: Message) => void>());
  const check = () => api<Status>('/comfyui/status').then(setStatus, () => setStatus(null));
  const checkBridge = () => api<Bridge>('/comfyui/bridge').then(setBridge, () => setBridge(null));
  const active = useActive();
  useEffect(() => { if (!active) return; check(); const timer = setInterval(check, 15_000); return () => clearInterval(timer); }, [active]);
  useEffect(() => { if (status?.reachable) checkBridge(); }, [status?.reachable]);
  const origin = status ? new URL(status.url).origin : '';
  useEffect(() => {
    const heard = (e: MessageEvent) => {
      const m = e.data as Message;
      if (e.origin !== origin || m?.vesper !== 1 || !m.id) return;
      const done = waiting.current.get(m.id);
      if (done) { waiting.current.delete(m.id); done(m); }
    };
    window.addEventListener('message', heard);
    return () => window.removeEventListener('message', heard);
  }, [origin]);
  /** Simple bridge requests can be retried; an editor load must never be resent. */
  const ask = async (type: string, extra: Record<string, unknown> = {}, tries = 20): Promise<Message> => {
    for (let i = 0; i < tries; i++) {
      const id = Math.random().toString(36).slice(2);
      const answer = new Promise<Message | null>(res => {
        waiting.current.set(id, res);
        setTimeout(() => { if (waiting.current.delete(id)) res(null); }, 1000);
      });
      frame.current?.contentWindow?.postMessage({ vesper: 1, id, type, ...extra }, origin);
      const m = await answer;
      if (m?.type === 'error') throw new Error(m.error);
      if (m) return m;
    }
    throw new Error('comfyui.no_bridge');
  };

  /** One non-retryable request, with a longer deadline for full workflow graphs. */
  const sendOnce = (type: string, extra: Record<string, unknown>, timeoutMs: number): Promise<Message> =>
    new Promise((resolve, reject) => {
      const target = frame.current?.contentWindow;
      if (!target || !origin) {
        reject(new Error('comfyui.no_bridge'));
        return;
      }
      const id = Math.random().toString(36).slice(2);
      const timer = setTimeout(() => {
        waiting.current.delete(id);
        reject(new Error('comfyui.no_bridge'));
      }, timeoutMs);
      waiting.current.set(id, message => {
        clearTimeout(timer);
        if (message.type === 'error') reject(new Error(message.error || 'comfyui.no_bridge'));
        else resolve(message);
      });
      target.postMessage({ vesper: 1, id, type, ...extra }, origin);
    });

  const openedAt = useRef(new Set<number>());
  // Only probe readiness repeatedly; send 'load' exactly once per opening.
  useEffect(() => {
    if (!opening || !status?.reachable || openedAt.current.has(opening.at)) return;
    openedAt.current.add(opening.at);
    let cancelled = false;
    setKind(opening.mode ?? '');
    setNote(t('comfyui.opening', { name: opening.name }));
    const openOnce = async () => {
      for (let i = 0; i < 45; i++) {
        if (cancelled) return;
        const pong = await ask('ping', {}, 1).catch(() => null);
        if (pong?.type === 'pong' && pong.ready) break;
        if (i === 44) throw new Error('comfyui.no_bridge');
        await new Promise(resolve => setTimeout(resolve, 1000));
      }
      if (cancelled) return;
      const message = await sendOnce('load', { workflow: opening.workflow, name: opening.name }, 90_000);
      if (!cancelled) setNote(message.type === 'loaded'
        ? t('comfyui.opened', { name: opening.name })
        : errorText('comfyui.no_bridge'));
    };
    void openOnce().catch((error: any) => {
      if (!cancelled) setNote(errorText(error?.code ?? error?.message ?? String(error)));
    });
    return () => { cancelled = true; };
  }, [opening?.at, status?.reachable]);
  const reopen = () => (opening ? api('/comfyui/open', { workflow: opening.workflow, name: opening.name }) : Promise.resolve())
    .then(() => window.open(status!.url, '_blank', 'noopener'), (e: any) => setNote(errorText(e?.code ?? String(e))));
  /** The workflow on the canvas becomes the one of every chat picture, or of one kind (vesper's placeholders put back in). */
  const useForPictures = async () => {
    setBusy(true);
    try {
      const taken = await ask('take', {}, 3);
      const placed = await api<{ workflow: string; placeholders: string[] }>('/ai-chat/images/workflow', { workflow: taken.workflow });
      await api('/ai-chat/roleplay', { images: kind ? { workflows: { [kind]: placed.workflow } } : { workflow: placed.workflow, engine: 'workflow' } }, 'PUT');
      const list = placed.placeholders.map(p => `%${p}%`).join(' ') || '—';
      setNote(kind ? t('comfyui.taken_kind', { kind: kindName(kind), list }) : t('comfyui.taken', { list }));
      ownKinds();
    } catch (e: any) { setNote(errorText(e?.code ?? e?.message ?? String(e))); } finally { setBusy(false); }
  };
  const install = () => {
    setBusy(true);
    return api('/comfyui/bridge', {}).then(checkBridge, (e: any) => setNote(errorText(e?.code ?? String(e)))).finally(() => setBusy(false));
  };
  const restart = async () => {
    setBusy(true);
    setNote(t('comfyui.restarting'));
    try {
      await api('/comfyui/restart', {});
      await new Promise(r => setTimeout(r, 4000));
      for (let i = 0; i < 60; i++) {
        const up = await api<Status>('/comfyui/status').catch(() => null);
        if (up?.reachable) break;
        await new Promise(r => setTimeout(r, 2000));
      }
      await check();
      await checkBridge();
      setFrameKey(k => k + 1);
      setNote('');
    } catch (e: any) { setNote(errorText(e?.code ?? String(e))); } finally { setBusy(false); }
  };
  if (!status) return <Stack grow align="center" justify="center"><Spinner /></Stack>;
  if (!status.reachable) {
    return (
      <Stack grow align="center" justify="center"><Empty>
        <EmptyHeader><EmptyMedia icon="image" /><EmptyTitle>{t('comfyui.down')}</EmptyTitle></EmptyHeader>
        <EmptyDescription>{t('comfyui.down_about')} <TypographyInlineCode>{status.url}</TypographyInlineCode></EmptyDescription>
        <Button icon="refresh" onClick={check}>{t('comfyui.retry')}</Button>
      </Empty></Stack>
    );
  }
  return (
    <Stack gap={0} className="vesper-comfyui">
      <Row gap={2} className="vesper-comfyui-bar">
        <TypographyMuted>{t('comfyui.up', { version: status.system?.comfyui_version ?? '' })}</TypographyMuted>
        {note && <TypographyMuted>· {note}</TypographyMuted>}
        {own.length > 0 && <Badge variant="outline">{t('comfyui.own_kinds', { list: own.map(k => `${kindName(k)} ✓`).join(' · ') })}</Badge>}
        <Spacer />
        {bridge?.loaded && (
          <NativeSelect className="vesper-comfyui-for" value={kind} aria-label={t('comfyui.use_for')} title={t('comfyui.use_for')} onChange={(e: any) => setKind(e.currentTarget.value)}>
            {KINDS.map(k => <option key={k} value={k}>{kindName(k)}</option>)}
          </NativeSelect>
        )}
        {bridge?.loaded && <Button size="sm" variant="outline" icon="download" loading={busy} onClick={useForPictures} title={t('comfyui.use_for_pictures_help')}>{t('comfyui.use_for_pictures')}</Button>}
        {bridge && !bridge.loaded && bridge.local && !bridge.installed && <Button size="sm" variant="outline" icon="plus" loading={busy} onClick={install} title={t('comfyui.bridge_help')}>{t('comfyui.bridge_install')}</Button>}
        {bridge?.loaded && bridge.local && !bridge.installed && <Button size="sm" variant="ghost" icon="refresh" loading={busy} onClick={() => install().then(() => setFrameKey(k => k + 1))} title={t('comfyui.bridge_help')}>{t('comfyui.bridge_update')}</Button>}
        {bridge && !bridge.loaded && bridge.installed && <Button size="sm" variant="outline" icon="refresh" loading={busy} onClick={restart} title={t('comfyui.restart_help')}>{t('comfyui.restart')}</Button>}
        <Button iconOnly size="sm" variant="ghost" icon="externalLink" title={t('comfyui.open_tab')} onClick={reopen} />
      </Row>
      <iframe key={frameKey} ref={frame} class="vesper-comfyui-frame" src={status.url} title="ComfyUI" />
    </Stack>
  );
}

export function ComfyUi() {
  const [tab, setTab] = useState('atelier');
  const [studioMedia, setStudioMedia] = useState<StudioMedium>(() => {
    try { return localStorage.getItem('vesper:atelier:media') === 'video' ? 'video' : 'image'; }
    catch { return 'image'; }
  });
  useEffect(() => {
    try { localStorage.setItem('vesper:atelier:media', studioMedia); } catch {}
  }, [studioMedia]);
  const [opening, setOpening] = useState<Opening | null>(null);
  // Chat → Atelier Image-to-Image uses the same module navigation channel as
  // workflows. The image is handed to Atelier, not silently generated.
  const [incomingImage, setIncomingImage] = useState<{ src: string; at: number } | null>(null);
  const [musicTarget, setMusicTarget] = useState<{ workspace?: string; path?: string } | null>(null);
  const [musicMode, setMusicMode] = useState('create');
  useEffect(() => {
    const receive = (event: Event) => {
      const domain = (event as CustomEvent<{ domain?: string }>).detail?.domain;
      if (domain === 'atelier' || domain === 'cinema') {
        setStudioMedia(domain === 'cinema' ? 'video' : 'image');
        setTab('atelier');
      } else if (domain === 'music') setTab('music');
    };
    window.addEventListener('vesper:prompt-apply', receive);
    return () => window.removeEventListener('vesper:prompt-apply', receive);
  }, []);
  useEffect(() => {
    const openAtelierFromCinema = (event: Event) => {
      if ((event as CustomEvent<{ open?: boolean }>).detail?.open) {
        setStudioMedia('image');
        setTab('atelier');
      }
    };
    window.addEventListener('vesper:cinema-to-atelier', openAtelierFromCinema);
    return () => window.removeEventListener('vesper:cinema-to-atelier', openAtelierFromCinema);
  }, []);
  useEffect(() => {
    const navigateToCinema = (event: Event) => {
      if ((event as CustomEvent<{ open?: boolean }>).detail?.open) {
        setStudioMedia('video');
        setTab('atelier');
      }
    };
    window.addEventListener('vesper:atelier-to-cinema', navigateToCinema);
    return () => window.removeEventListener('vesper:atelier-to-cinema', navigateToCinema);
  }, []);
  const [controlBusy, setControlBusy] = useState(false);
  const [controlMessage, setControlMessage] = useState('');
  const [powerState, setPowerState] = useState<ComfyPowerState>('checking');
  const powerTransition = useRef<{ state: ComfyPowerState; at: number } | null>(null);

  // The header is always mounted, even when the embedded ComfyUI editor is
  // hidden. Read live health independently, and reconcile transitional states
  // with the server rather than trusting the last button clicked.
  useEffect(() => {
    let mounted = true;
    let checking = false;
    const poll = async () => {
      if (checking) return;
      checking = true;
      try {
        const status = await api<Status>('/comfyui/status');
        if (!mounted) return;
        const transition = powerTransition.current;
        if (transition) {
          const age = Date.now() - transition.at;
          const complete = transition.state === 'stopping'
            ? !status.reachable
            : status.reachable && age >= 2000;
          if (complete || age > 120_000) {
            powerTransition.current = null;
            setPowerState(status.reachable ? 'running' : 'stopped');
          }
        } else {
          setPowerState(status.reachable ? 'running' : 'stopped');
        }
      } catch {
        // Failure to reach Vesper is not proof that ComfyUI is stopped.
        if (mounted && !powerTransition.current) setPowerState('checking');
      } finally {
        checking = false;
      }
    };
    void poll();
    const interval = window.setInterval(() => { void poll(); }, 5000);
    return () => { mounted = false; window.clearInterval(interval); };
  }, []);
  const [jobProgress, setJobProgress] = useState<Record<string, number | null>>({});
  useEffect(() => {
    const music = (event: Event) => setMusicMode((event as CustomEvent<string>).detail);
    const job = (event: Event) => {
      const data = (event as CustomEvent<{ area: string; busy: boolean; percent: number }>).detail;
      setJobProgress(previous => ({
        ...previous,
        [data.area]: data.busy ? data.percent : null,
      }));
    };
    window.addEventListener('vesper:comfyui-music-mode', music);
    window.addEventListener('vesper:comfyui-job-progress', job);
    return () => {
      window.removeEventListener('vesper:comfyui-music-mode', music);
      window.removeEventListener('vesper:comfyui-job-progress', job);
    };
  }, []);

  const doControl = async (action: 'unload' | 'clear_cache' | 'start' | 'restart' | 'shutdown') => {
    if (action === 'restart' || action === 'shutdown') {
      if (!window.confirm(t(action === 'restart'
        ? 'comfyui.control.confirm_restart' : 'comfyui.control.confirm_shutdown'))) return;
    }
    if (controlBusy) return;
    const nextState: ComfyPowerState | null =
      action === 'start' ? 'starting' :
      action === 'restart' ? 'restarting' :
      action === 'shutdown' ? 'stopping' : null;
    if (nextState) {
      powerTransition.current = { state: nextState, at: Date.now() };
      setPowerState(nextState);
    }
    setControlBusy(true);
    setControlMessage('');
    try {
      const result = await api<{ already_running?: boolean }>('/comfyui/control', { action }, 'POST');
      if (action === 'start' && result?.already_running) {
        powerTransition.current = null;
        setPowerState('running');
        setControlMessage(t('comfyui.control.already_running'));
      } else {
        setControlMessage(t('comfyui.control.sent_' + action));
      }
    } catch (error: any) {
      powerTransition.current = null;
      if (nextState) setPowerState('checking');
      setControlMessage(errorText(error?.code ?? error?.message ?? String(error)));
    } finally {
      setControlBusy(false);
    }
  };

  const showWorkflow = async () => {
    if (tab !== 'atelier' && tab !== 'music') return;
    const area = tab === 'atelier' && studioMedia === 'video' ? 'cinema' : tab;
    const mode = area === 'atelier'
      ? (localStorage.getItem('vesper:atelier:gen_mode') || 't2i')
      : area === 'cinema'
        ? (localStorage.getItem('vesper:cinema:mode') || 't2v')
        : musicMode;
    setControlBusy(true);
    setControlMessage('');
    try {
      const model = area === 'atelier'
        ? (localStorage.getItem('vesper:atelier:model') || '')
        : '';
      let result: { name: string; workflow: unknown };
      if (area === 'atelier' && mode === 'canvas') {
        const operation = localStorage.getItem('vesper:atelier:canvas_tool') || 'inpaint';
        const engine = localStorage.getItem('vesper:atelier:canvas_engine') || 'qwen';
        const mask = operation === 'inpaint'
          ? localStorage.getItem('vesper:atelier:mask') || null : null;
        let base = localStorage.getItem('vesper:atelier:base') || null;
        let width = 896;
        let height = 1280;
        if (mask && !base) {
          // Match Atelier's blank-canvas inpaint behavior: a white image
          // is synthesized from the brush-mask dimensions.
          const img = new Image();
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error('atelier.canvas_invalid_mask'));
            img.src = mask;
          });
          const blank = document.createElement('canvas');
          blank.width = img.naturalWidth;
          blank.height = img.naturalHeight;
          const context = blank.getContext('2d');
          if (!context) throw new Error('atelier.canvas_unavailable');
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, blank.width, blank.height);
          base = blank.toDataURL('image/png');
        }
        if (base) {
          const source = new Image();
          await new Promise<void>((resolve, reject) => {
            source.onload = () => resolve();
            source.onerror = () => reject(new Error('atelier.canvas_invalid_base'));
            source.src = base!;
          });
          width = source.naturalWidth;
          height = source.naturalHeight;
        }
        const outpaint = operation === 'outpaint'
          ? JSON.parse(localStorage.getItem('vesper:atelier:outpaint') || '{}') : null;
        result = await api<{ name: string; workflow: unknown }>('/comfyui/workflow-canvas', {
          model, base, mask, operation, engine, outpaint, width, height,
        }, 'POST');
      } else {
        const query = new URLSearchParams({ area, mode, model });
        result = await api<{ name: string; workflow: unknown }>(
          '/comfyui/workflow-template?' + query.toString()
        );
      }
      setOpening({
        workflow: result.workflow,
        name: result.name,
        mode,
        at: Date.now(),
      });
      setTab('comfy');
    } catch (error: any) {
      setControlMessage(errorText(error?.code ?? error?.message ?? String(error)));
    } finally {
      setControlBusy(false);
    }
  };
  useEffect(() => {
    // A workflow sent here (the chat pictures' "Open in ComfyUI"): onto the canvas.
    const take = (link: Link | null) => {
      if (link?.id === 'music') {
        setMusicTarget({ workspace: link.data?.workspace, path: link.data?.path });
        setTab('music');
        return;
      }
      if (typeof link?.data?.image === 'string' && link.data.image) {
        setIncomingImage({ src: link.data.image, at: Date.now() });
        setStudioMedia('image');
        setTab('atelier');
        return;
      }
      if (!link?.data?.workflow) return;
      setOpening({ workflow: link.data.workflow, name: link.data.name ?? 'vesper', mode: link.data.mode, at: Date.now() });
      setTab('comfy');
    };
    take(takeLink('comfyui'));
    return onNavigate(link => { if (link.view === 'comfyui') take(takeLink('comfyui')); });
  }, []);
  return (
    <Tabs value={tab} onValueChange={setTab} className="vesper-comfyui-tabs">
      <TabsList>
        <TabsTrigger value="atelier">{t('comfyui.studio_name')}</TabsTrigger>
        <TabsTrigger value="prompts">{t('prompts.title')}</TabsTrigger>
        <TabsTrigger value="comfy">ComfyUI</TabsTrigger>
        <TabsTrigger value="music">{t('comfyui.music_audio')}</TabsTrigger>
        <div className="vesper-comfyui-tab-actions">
          {jobProgress.atelier != null && <Badge variant="outline">Atelier {jobProgress.atelier}%</Badge>}
          {jobProgress.cinema != null && <Badge variant="outline">Cinema {jobProgress.cinema}%</Badge>}
          {controlMessage && <span className="vesper-comfyui-action-message" title={controlMessage}>{controlMessage}</span>}
          <DropdownMenu>
            <DropdownMenuTrigger>
              <Button iconOnly icon="layers" size="sm" variant="ghost" disabled={controlBusy}
                title={t('comfyui.control.memory')} aria-label={t('comfyui.control.memory')} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem icon="layers" onClick={() => void doControl('unload')}>
                {t('comfyui.control.unload')}
              </DropdownMenuItem>
              <DropdownMenuItem icon="trash" onClick={() => void doControl('clear_cache')}>
                {t('comfyui.control.clear_cache')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger>
              <Button iconOnly icon="power" size="sm" variant="ghost" disabled={controlBusy}
                className={`vesper-comfyui-power vesper-comfyui-power-${powerState}`}
                title={t('comfyui.control.power') + ' · ' + t('comfyui.control.status_' + powerState)}
                aria-label={t('comfyui.control.power') + ' · ' + t('comfyui.control.status_' + powerState)}
                aria-live="polite" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem icon="play"
                disabled={controlBusy || powerState === 'running' ||
                  powerState === 'starting' || powerState === 'restarting' || powerState === 'stopping'}
                onClick={() => void doControl('start')}>
                {t('comfyui.control.start')}
              </DropdownMenuItem>
              <DropdownMenuItem icon="refresh" disabled={controlBusy || powerState !== 'running'}
                onClick={() => void doControl('restart')}>
                {t('comfyui.control.restart')}
              </DropdownMenuItem>
              <DropdownMenuItem icon="power" danger
                disabled={controlBusy || powerState !== 'running'}
                onClick={() => void doControl('shutdown')}>
                {t('comfyui.control.shutdown')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button iconOnly icon="workflow" size="sm" variant="ghost"
            title={t('comfyui.control.open_workflow')}
            aria-label={t('comfyui.control.open_workflow')}
            disabled={controlBusy || (tab !== 'atelier' && tab !== 'music')}
            onClick={() => void showWorkflow()} />
        </div>
      </TabsList>
      <TabsContent value="atelier" forceMount className="vesper-comfyui-pane">
        <AtelierStudio medium={studioMedia} onMediaChange={setStudioMedia} incomingImage={incomingImage} />
      </TabsContent>
      <TabsContent value="prompts" forceMount className="vesper-comfyui-pane"><Prompts /></TabsContent>
      <TabsContent value="comfy" forceMount className="vesper-comfyui-pane"><Engine opening={opening} /></TabsContent>
      <TabsContent value="music" forceMount className="vesper-comfyui-pane"><MusicAudio navTarget={musicTarget} /></TabsContent>
    </Tabs>
  );
}
