// Vesper Cinema — Motor de Video nativo (MiniMax H3 / T2V / I2V / V2V / Inpaint)
import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { AdaptiveWorkspace, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { ForgeDimensions, ForgeSliderRow, ForgeReferenceRow, ForgeReferenceEmpty } from '../shared/ForgeOptions.tsx';
import { StudioMediaSwitch, type StudioMedium } from '../shared/StudioMediaSwitch.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { PromptComposer } from '/ui/components/basics/composer/PromptComposer.tsx';
import { PromptVoiceTranslate } from '../../../../shared/PromptVoiceTranslate.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { api, ApiError } from '../../../../api';
import { comfyWebSocketUrl } from '../../scripts/connection.ts';
import { blobToDataURL } from '../../scripts/video-tools.ts';
import { CinemaWorkbench } from './CinemaWorkbench.tsx';
import { t } from '../../../../i18n';
import './cinema.css';

const LS_CINEMA_OUT = 'vesper:cinema:outputs';
const LS_CINEMA_PROMPT = 'vesper:cinema:prompt';
const LS_CINEMA_NEG = 'vesper:cinema:neg_prompt';
const LS_CINEMA_TRACK = 'vesper:cinema:track_prompt';
const LS_CINEMA_MODE = 'vesper:cinema:mode';
const LS_CINEMA_DURATION = 'vesper:cinema:duration';
const LS_CINEMA_RESOLUTION = 'vesper:cinema:resolution';
const LS_CINEMA_SEED = 'vesper:cinema:seed';
const SESSION_CINEMA_JOB = 'vesper:cinema:active_job';
const LS_ATELIER_OUT = 'vesper:atelier:outputs';
const LS_CINEMA_REF = 'vesper:cinema:reference_image';

// Presets de Cinema independientes de las resoluciones de imagen de Atelier.
// El compositor visual y sus estilos sí son compartidos.
const VIDEO_PRESETS = [
  { name: 'HD · Cinemático', detail: '16:9', w: 1344, h: 768 },
  { name: 'Rápido', detail: '16:9', w: 960, h: 544 },
  { name: 'Vertical · Móvil', detail: '9:16', w: 768, h: 1344 },
  { name: 'Cuadrado', detail: '1:1', w: 768, h: 768 },
] as const;
// MiniMax H3 genera cuadros en bloques de 17 más un inicio de 5 cuadros.
const alignedCinemaFrames = (seconds: number) => 5 + Math.ceil(Math.max(0, Math.round(seconds * 24) - 5) / 17) * 17;
type VideoMode = 't2v' | 'i2v' | 'v2v' | 'inpaint';
type VideoItem = { url: string; id: string; prompt: string; at: number; mode: VideoMode; duration: number; label?: string; favorite?: boolean };
type CinemaJob = { pid: string; prompt: string; mode: VideoMode; duration: number; startedAt: number };

function pendingCinemaJob(): CinemaJob | null {
  try {
    const raw = localStorage.getItem(SESSION_CINEMA_JOB) || sessionStorage.getItem(SESSION_CINEMA_JOB);
    if (!raw) return null;
    const job = JSON.parse(raw) as CinemaJob;
    if (typeof job.pid === 'string' && job.pid && typeof job.startedAt === 'number' &&
        Date.now() - job.startedAt < 24 * 60 * 60 * 1000) return job;
    localStorage.removeItem(SESSION_CINEMA_JOB);
    sessionStorage.removeItem(SESSION_CINEMA_JOB);
  } catch {}
  return null;
}

function loadLS<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function Cinema({ onMediaChange }: {
  onMediaChange?: (medium: StudioMedium) => void;
} = {}) {
  const [mode, setMode] = useState<VideoMode>(() => {
    try {
      return (localStorage.getItem(LS_CINEMA_MODE) as VideoMode) || 't2v';
    } catch {
      return 't2v';
    }
  });

  const [prompt, setPrompt] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_CINEMA_PROMPT) || 'Cinematic shot of a warrior standing on a mountain peak at golden hour, wind blowing hair, highly detailed, photorealistic 8k';
    } catch {
      return '';
    }
  });

  const [negPrompt, setNegPrompt] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_CINEMA_NEG) || 'blurry, low quality, distorted, extra limbs, bad anatomy';
    } catch {
      return '';
    }
  });

  const [trackSubject, setTrackSubject] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_CINEMA_TRACK) || 'person, woman, subject';
    } catch {
      return 'person, woman, subject';
    }
  });

  useEffect(() => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ domain: string; workflow: string; text: string; negative_text?: string }>).detail;
      if (detail?.domain !== 'cinema') return;
      setPrompt(detail.text);
      if (detail.negative_text) setNegPrompt(detail.negative_text);
      const workflow = detail.workflow === 'video-inpaint' ? 'inpaint' : detail.workflow;
      if (['t2v', 'i2v', 'v2v', 'inpaint'].includes(workflow)) setMode(workflow as VideoMode);
      setLog('✓ Prompt aplicado desde la biblioteca. Revisa las referencias antes de generar.');
    };
    window.addEventListener('vesper:prompt-apply', receive);
    return () => window.removeEventListener('vesper:prompt-apply', receive);
  }, []);

  const [promptTab, setPromptTab] = useState<'pos' | 'neg' | 'track'>('pos');
  const [duration, setDuration] = useState<number>(() => {
    const value = loadLS<number>(LS_CINEMA_DURATION, 5);
    return Number.isFinite(value) && value >= 2 && value <= 6 ? Math.round(value * 2) / 2 : 5;
  });
  const [resolution, setResolution] = useState<string>(() => {
    const value = loadLS<string>(LS_CINEMA_RESOLUTION, '1344x768');
    return /^\d{3,4}x\d{3,4}$/.test(value) ? value : '1344x768';
  });
  const [selectedAspect, setSelectedAspect] = useState(() =>
    VIDEO_PRESETS.find(p => `${p.w}x${p.h}` === resolution)?.detail || '16:9');
  const [seedInput, setSeedInput] = useState<string>(() => loadLS<string>(LS_CINEMA_SEED, ''));
  const [videoW, videoH] = resolution.split('x').map(Number);
  const setVideoDimension = (w: number, h: number) => setResolution(`${w}x${h}`);
  const exactFrames = alignedCinemaFrames(duration);

  const [baseImage, setBaseImage] = useState<string | null>(() => {
    try { return localStorage.getItem(LS_CINEMA_REF); } catch { return null; }
  });
  const [baseVideo, setBaseVideo] = useState<string | null>(null);

  const [outputs, setOutputs] = useState<VideoItem[]>(() => loadLS<VideoItem[]>(LS_CINEMA_OUT, []));
  const [idx, setIdx] = useState<number>(0);
  const cur = outputs[idx] ?? outputs[outputs.length - 1];

  // The tab stays mounted while hidden; this session checkpoint also
  // reconnects to a queued ComfyUI job after a browser reload.
  const activeJob = useRef<CinemaJob | null>(pendingCinemaJob());
  const [busy, setBusy] = useState(Boolean(activeJob.current));
  const [genState, setGenState] = useState<'idle' | 'working' | 'success' | 'error'>(
    activeJob.current ? 'working' : 'idle'
  );
  const [progressPct, setProgressPct] = useState(activeJob.current ? 5 : 0);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('vesper:comfyui-job-progress', {
      detail: { area: 'cinema', busy, percent: progressPct }
    }));
  }, [busy, progressPct]);
  const [log, setLog] = useState(activeJob.current ? 'Recuperando generación de ComfyUI…' : '');
  const [copied, setCopied] = useState(false);
  const [deletingVideo, setDeletingVideo] = useState(false);

  const resetTimerRef = useRef<any>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const finishJob = (pid: string) => {
    if (activeJob.current?.pid !== pid) return;
    activeJob.current = null;
    try { localStorage.removeItem(SESSION_CINEMA_JOB); sessionStorage.removeItem(SESSION_CINEMA_JOB); } catch {}
  };

  const scheduleReset = (delay = 5000) => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => {
      setGenState('idle');
    }, delay);
  };

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      if (wsRef.current) {
        try { wsRef.current.close(); } catch {}
      }
    };
  }, []);

  useEffect(() => {
    try { localStorage.setItem(LS_CINEMA_MODE, mode); } catch {}
  }, [mode]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_CINEMA_DURATION, JSON.stringify(duration));
      localStorage.setItem(LS_CINEMA_RESOLUTION, JSON.stringify(resolution));
      localStorage.setItem(LS_CINEMA_SEED, JSON.stringify(seedInput));
    } catch {}
  }, [duration, resolution, seedInput]);

  useEffect(() => {
    try { localStorage.setItem(LS_CINEMA_PROMPT, prompt); } catch {}
  }, [prompt]);

  useEffect(() => {
    try { localStorage.setItem(LS_CINEMA_NEG, negPrompt); } catch {}
  }, [negPrompt]);

  useEffect(() => {
    try { localStorage.setItem(LS_CINEMA_TRACK, trackSubject); } catch {}
  }, [trackSubject]);

  useEffect(() => {
    try { localStorage.setItem(LS_CINEMA_OUT, JSON.stringify(outputs)); } catch {}
  }, [outputs]);

  // The selected Atelier image is shared across the mounted ComfyUI tabs.
  useEffect(() => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ url?: string; open?: boolean }>).detail;
      if (!detail?.url) return;
      setBaseImage(detail.url);
      setMode('i2v');
      setLog('✓ Atelier image ready for Image to Video');
    };
    window.addEventListener('vesper:atelier-to-cinema', receive);
    return () => window.removeEventListener('vesper:atelier-to-cinema', receive);
  }, []);

  // Do not retain a Cinema reference to a file removed from ComfyUI.
  useEffect(() => {
    const clearDeleted = (event: Event) => {
      const url = (event as CustomEvent<{ url?: string }>).detail?.url;
      if (!url) return;
      setBaseImage(previous => previous === url ? null : previous);
    };
    window.addEventListener('vesper:atelier-image-deleted', clearDeleted);
    return () => window.removeEventListener('vesper:atelier-image-deleted', clearDeleted);
  }, []);

  // Import the explicitly selected Atelier image; fall back to its history.
  const importFromAtelier = () => {
    try {
      const current = localStorage.getItem(LS_CINEMA_REF);
      if (current) {
        setBaseImage(current);
        setMode('i2v');
        setLog('✓ Imagen seleccionada de Atelier');
        return;
      }
    } catch {}
    try {
      const atelierOuts = loadLS<any[]>(LS_ATELIER_OUT, []);
      if (atelierOuts.length > 0) {
        const last = atelierOuts[atelierOuts.length - 1];
        if (last?.url) {
          setBaseImage(last.url);
          if (mode === 't2v') setMode('i2v');
          setLog('✓ Imagen importada desde Atelier como referencia');
          scheduleReset(3000);
          return;
        }
      }
    } catch {}
    setLog('No hay imágenes previas en Atelier');
  };

  // Dedicated image upload
  const handleImageUpload = (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const image = reader.result as string;
      setBaseImage(image);
      try { localStorage.setItem(LS_CINEMA_REF, image); } catch {}
    };
    reader.readAsDataURL(file);
  };

  // Dedicated video upload
  const handleVideoUpload = (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setBaseVideo(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  // Generic file upload handler
  const handleFileUpload = (e: any) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVid = file.type.startsWith('video/');
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      if (isVid) {
        setBaseVideo(result);
        if (mode !== 'v2v' && mode !== 'inpaint') setMode('v2v');
      } else {
        setBaseImage(result);
        if (mode === 't2v') setMode('i2v');
      }
    };
    reader.readAsDataURL(file);
  };

  // Poll history for video output
  const pollHistory = async (pid: string, tries = 0) => {
    if (tries > 1800) {
      setLog('ComfyUI sigue trabajando; esperando el video…');
      setTimeout(() => pollHistory(pid, 1800), 10000);
      return;
    }
    try {
      const res: any = await api(`/comfyui/history/${pid}`);
      if (activeJob.current?.pid !== pid) return;
      const entry = res[pid];
      if (entry?.status?.status_str === 'error') {
        const errors = (entry.status.messages || [])
          .filter((message: any) => message[0] === 'execution_error')
          .map((message: any) => message[1]?.exception_message || message[1]?.node_type)
          .filter(Boolean);
        finishJob(pid);
        setBusy(false);
        setGenState('error');
        setLog(`❌ ${errors.join('; ') || 'ComfyUI video execution failed'}`);
        scheduleReset(8000);
        return;
      }
      if (entry?.outputs) {
        const videoUrls: string[] = [];
        Object.values(entry.outputs as any).forEach((node: any) => {
          // Check videos, gifs or images
          const vids = node.videos || node.gifs || node.images || [];
          vids.forEach((im: any) => {
            // The advanced graph also returns the input video and temporary
            // tracking-mask previews. Only display completed output videos.
            const name = String(im.filename || '');
            const isVideo = /\.(mp4|webm|mov|mkv)$/i.test(name);
            if (isVideo && im.type === 'output') {
              videoUrls.push(
                `/api/comfyui/view?filename=${encodeURIComponent(name)}&subfolder=${encodeURIComponent(
                  im.subfolder || ''
                )}&type=output`
              );
            }
          });
        });

        if (videoUrls.length > 0) {
          if (wsRef.current) {
            try { wsRef.current.close(); } catch {}
            wsRef.current = null;
          }
          setProgressPct(100);
          const job = activeJob.current?.pid === pid ? activeJob.current : null;
          const newItems: VideoItem[] = videoUrls.map((url) => ({
            url,
            id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            prompt: job?.prompt ?? prompt,
            at: Date.now(),
            mode: job?.mode ?? mode,
            duration: job?.duration ?? duration,
          }));
          // Persist the completed video before clearing the active job.
          // Do not lose it if this panel unmounts while the callback runs.
          const saved = loadLS<VideoItem[]>(LS_CINEMA_OUT, []);
          const known = new Set(saved.map(item => item.url));
          const next = [...saved, ...newItems.filter(item => !known.has(item.url))];
          try { localStorage.setItem(LS_CINEMA_OUT, JSON.stringify(next)); } catch {}
          setOutputs(next);
          setIdx(next.length - 1);
          finishJob(pid);
          setBusy(false);
          setGenState('success');
          scheduleReset(5000);
          setLog(`✓ Video forjado con éxito (${videoUrls.length})`);
          return;
        }
      }

      if (entry?.status?.completed && entry.status.status_str === 'success') {
        finishJob(pid);
        setBusy(false);
        setGenState('error');
        setLog('❌ ComfyUI finished, but the workflow returned no video file.');
        scheduleReset(8000);
        return;
      }

      setProgressPct((prev) => {
        const fallback = Math.min(95, Math.round(5 + tries * 2));
        return Math.max(prev, fallback);
      });
      setLog(`MiniMax forjando video... (${tries})`);
      setTimeout(() => pollHistory(pid, tries + 1), 1500);
    } catch (e: any) {
      setTimeout(() => pollHistory(pid, tries + 1), 2000);
    }
  };

  useEffect(() => {
    const job = activeJob.current;
    if (job) pollHistory(job.pid);
  }, []);

  const forgeVideo = async () => {
    const missingInput =
      mode === 'i2v' ? (!baseImage ? 'Upload a reference image.' : '') :
      mode === 'v2v' ? (!baseVideo ? 'Upload a source video.' : '') :
      mode === 'inpaint' ?
        (!baseVideo ? 'Upload a source video.' :
         !baseImage ? 'Upload a replacement image.' : '') : '';
    if (missingInput) {
      setGenState('error');
      setLog(`❌ ${missingInput}`);
      scheduleReset(5000);
      return;
    }

    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    setBusy(true);
    setGenState('working');
    setProgressPct(5);
    setLog('Subiendo parámetros a MiniMax H3...');

    const clientId = `cinema_${Date.now()}`;
    try {
      // Progress events come from the configured ComfyUI PC, not the laptop.
      const status = await api<{ url: string; reachable: boolean }>('/comfyui/status');
      if (!status.reachable || !status.url) throw new Error('ComfyUI unavailable');
      const ws = new WebSocket(comfyWebSocketUrl(status.url, clientId));
      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'progress') {
            const { value, max } = msg.data || {};
            if (Number.isFinite(value) && Number.isFinite(max) && max > 0) {
              setProgressPct(Math.min(99, Math.max(0, Math.round((value / max) * 100))));
            }
          }
        } catch {}
      };
      wsRef.current = ws;
    } catch {}

    const [w, h] = resolution.split('x').map(Number);
    try {
      const body = {
        mode,
        prompt,
        negative_prompt: negPrompt,
        track_subject: mode === 'inpaint' || mode === 'v2v' ? trackSubject : undefined,
        duration,
        width: w,
        height: h,
        fps: 24,
        seed: /^\d+$/.test(seedInput.trim()) && Number(seedInput) <= 4294967295
          ? Number(seedInput) : undefined,
        // Do not send stale images/videos carried over from other modes.
        base_image: (mode === 'i2v' || mode === 'inpaint') ? baseImage || undefined : undefined,
        base_video: (mode === 'v2v' || mode === 'inpaint') ? baseVideo || undefined : undefined,
        client_id: clientId,
      };

      const res: any = await api('/comfyui/cinema/generate', body, 'POST');
      setLog(res.message || `En cola: ${res.comfy_prompt_id}`);
      if (res.comfy_prompt_id) {
        const job: CinemaJob = { pid: res.comfy_prompt_id, mode, prompt, duration, startedAt: Date.now() };
        activeJob.current = job;
        try { localStorage.setItem(SESSION_CINEMA_JOB, JSON.stringify(job)); } catch {}
        pollHistory(job.pid);
      } else {
        setBusy(false);
        setGenState('error');
        scheduleReset(5000);
      }
    } catch (e: any) {
      if (wsRef.current) {
        try { wsRef.current.close(); } catch {}
        wsRef.current = null;
      }
      const err = e as ApiError;
      setLog('❌ ' + (err.code ? err.code + ': ' : '') + (err.detail || err.message || 'Error desconocido'));
      setBusy(false);
      setGenState('error');
      scheduleReset(5000);
    }
  };

  const downloadCurrent = (e?: any) => {
    e?.stopPropagation();
    if (!cur?.url) return;
    const a = document.createElement('a');
    a.href = cur.url;
    a.download = `cinema_${Date.now()}.mp4`;
    a.click();
  };

  const copyPrompt = (e?: any) => {
    e?.stopPropagation();
    if (!cur?.prompt) return;
    navigator.clipboard?.writeText(cur.prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const useVideoFor = (url: string, target: 'v2v' | 'inpaint') => {
    setBaseVideo(url);
    setMode(target);
    setLog('✓ Vídeo cargado como referencia para ' + (target === 'v2v' ? 'Video a Video' : 'Inpaint'));
  };
  const useFrameFor = (image: string, target: 'i2v' | 'atelier') => {
    if (target === 'i2v') {
      setBaseImage(image);
      setMode('i2v');
      try { localStorage.setItem(LS_CINEMA_REF, image); } catch {}
      setLog('✓ Fotograma capturado. Listo para Imagen a Vídeo.');
    } else {
      window.dispatchEvent(new CustomEvent('vesper:cinema-to-atelier', { detail: { url: image, open: true } }));
      setLog('✓ Fotograma enviado a Atelier para Image to Image.');
    }
  };
  const useClipForV2V = async (clip: Blob) => {
    const image = await blobToDataURL(clip);
    setBaseVideo(image);
    setMode('v2v');
  };
  const updateTake = (id: string, values: Partial<VideoItem>) =>
    setOutputs(old => old.map(item => item.id === id ? { ...item, ...values } : item));
  const removeTake = (fromDisk: boolean) => async () => {
    if (!cur || deletingVideo) return;
    const selected = cur;
    const message = fromDisk ? '¿Eliminar permanentemente el vídeo del disco de ComfyUI y del historial? No se puede deshacer.' : '¿Quitar esta toma del historial de Cinema? El archivo permanecerá en ComfyUI.';
    if (!window.confirm(message)) return;
    setDeletingVideo(true);
    try {
      if (fromDisk) await api('/comfyui/cinema/delete-output', { url: selected.url }, 'POST');
      setOutputs(old => old.filter(item => fromDisk ? item.url !== selected.url : item.id !== selected.id));
      setIdx(old => Math.max(0, old - 1));
      if (fromDisk && baseVideo === selected.url) setBaseVideo(null);
      setLog(fromDisk ? '✓ Vídeo eliminado del disco y del historial.' : '✓ Toma retirada del historial.');
    } catch (error: any) {
      setLog('❌ No se pudo eliminar: ' + (error?.detail || error?.message || String(error)));
    } finally { setDeletingVideo(false); }
  };

  return (
    <Stack gap={0} w="fill" h="fill" className="vesper-cinema">
      {/* ── BARRA SUPERIOR: MODOS CINEMATOGRÁFICOS ── */}
      <Row gap={1} align="center" className="vesper-cinema-topbar">
        {onMediaChange && <StudioMediaSwitch medium="video" onChange={onMediaChange} />}
        <Row gap={2} scroll align="center" className="vesper-cinema-topbar-scroll">
        <ToggleGroup
          value={mode}
          onValueChange={(v: string | null) => v && setMode(v as VideoMode)}
        >
          <ToggleGroupItem value="t2v" icon="sparkles" title="Texto a Video (Generación pura con MiniMax H3)">
            T2V
          </ToggleGroupItem>
          <ToggleGroupItem value="i2v" icon="image" title="Imagen a Video (Anima una imagen de referencia)">
            I2V
          </ToggleGroupItem>
          <ToggleGroupItem value="v2v" icon="play" title="Video a Video (Transforma un video existente)">
            V2V
          </ToggleGroupItem>
          <ToggleGroupItem value="inpaint" icon="brush" title="Lienzo / Inpainting con Referencias">
            Inpaint
          </ToggleGroupItem>
        </ToggleGroup>

        <div style={{ width: 1, height: 20, background: 'var(--vesper-border)', margin: '0 4px' }} />

        <Badge variant="outline">🎬 MiniMax H3 Fast · 24 FPS</Badge>

        <Spacer />

        {busy && (
          <Row gap={1} align="center">
            <div className="vesper-cinema-progress-container" style={{ minWidth: 120 }}>
              <div className="vesper-cinema-progress-header">
                <Spinner size={12} />
                <span>Forjando {progressPct}%</span>
              </div>
              <div className="vesper-cinema-progress-track">
                <div
                  className="vesper-cinema-progress-bar"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          </Row>
        )}
        </Row>
      </Row>

      {/* ── ÁREA PRINCIPAL DE TRABAJO (SIDEBAR + REPRODUCTOR) ── */}
      <AdaptiveWorkspace className="vesper-cinema-workspace" settingsLabel="Configuración" contentLabel="Vídeo y Forjar"
        footer={<PromptComposer
          editor={<Stack grow gap={0}>
            {promptTab === 'pos' ? (
              <Textarea
                value={prompt}
                onInput={(e: any) => {
                  setPrompt(e.target.value);
                  if (!busy && genState !== 'idle') setGenState('idle');
                }}
                rows={1}
                autoGrow maxRows={5}
                placeholder="Describe la escena, iluminación, movimientos de cámara y sonido..."
                className="vesper-cinema-prompt-input"
              />
            ) : promptTab === 'track' ? (
              <Textarea
                value={trackSubject}
                onInput={(e: any) => {
                  setTrackSubject(e.target.value);
                  if (!busy && genState !== 'idle') setGenState('idle');
                }}
                rows={1}
                autoGrow maxRows={5}
                placeholder="person, woman, full body (sujetos para rastrear con SAM 3.1)..."
                className="vesper-cinema-prompt-input"
              />
            ) : (
              <Textarea
                value={negPrompt}
                onInput={(e: any) => {
                  setNegPrompt(e.target.value);
                  if (!busy && genState !== 'idle') setGenState('idle');
                }}
                rows={1}
                autoGrow maxRows={5}
                placeholder="blurry, distorted, low quality, artifacts, glitch..."
                className="vesper-cinema-prompt-input"
              />
            )}
          </Stack>}
          nearSend={<PromptVoiceTranslate
            value={promptTab === 'pos' ? prompt : promptTab === 'track' ? trackSubject : negPrompt}
            onChange={promptTab === 'pos' ? setPrompt : promptTab === 'track' ? setTrackSubject : setNegPrompt}
            onSend={forgeVideo}
          />}
          tools={<>
            <ToggleGroup
              value={promptTab}
              onValueChange={(v: string | null) => v && setPromptTab(v as 'pos' | 'neg' | 'track')}
            >
              <ToggleGroupItem value="pos" icon="sparkles">Director Prompt</ToggleGroupItem>
              {(mode === 'inpaint' || mode === 'v2v') && (
                <ToggleGroupItem value="track" icon="crosshair" title="Sujeto a segmentar y rastrear con SAM 3.1">
                  Rastreador SAM3 {trackSubject.trim() ? '•' : ''}
                </ToggleGroupItem>
              )}
              <ToggleGroupItem value="neg" icon="close">
                Negativo {negPrompt.trim() ? '•' : ''}
              </ToggleGroupItem>
            </ToggleGroup>
            <Button size="xs" variant="ghost" onClick={() => {
              if (promptTab === 'pos') setPrompt('');
              else if (promptTab === 'track') setTrackSubject('');
              else setNegPrompt('blurry, low quality, distorted, artifacts');
              if (!busy) setGenState('idle');
            }}>{promptTab === 'neg' ? 'Reset estándar' : 'Limpiar'}</Button>
          </>}
          onSend={forgeVideo}
          disabled={busy}
          sendTitle={t('chat.send')}
        />}>
        {/* PANEL LATERAL IZQUIERDO: CONFIGURACIÓN */}
        <Stack gap={0} className="vesper-forge-sidebar vesper-cinema-sidebar vesper-adaptive-sidebar">
          {/* El mismo patrón Checkpoint de Atelier, pero motor propio de Cinema. */}
          <Stack gap={2} className="vesper-forge-section vesper-cinema-section">
            <Row gap={2} align="center">
              <span class="vesper-forge-label vesper-cinema-label">Checkpoint</span>
              <Spacer />
              <Badge variant="outline">Vídeo</Badge>
            </Row>
            <Stack gap={1} className="vesper-forge-engine">
              <Row gap={1} align="center">
                <Badge variant="accent">MiniMax H3 Fast</Badge>
                <Spacer />
                <TypographyMuted style={{ fontSize: 10 }}>24 FPS</TypographyMuted>
              </Row>
              <TypographyMuted style={{ fontSize: 11 }}>
                Motor de vídeo seleccionado por el flujo de Cinema.
                Los checkpoints de imagen de Atelier no cambian este modelo.
              </TypographyMuted>
            </Stack>
          </Stack>

          {/* 3. Base / Referencia (para I2V, V2V o Inpaint) */}
          {mode === 'inpaint' ? (
            <>
              {/* En Inpainting mostramos Video Fuente + Imagen de Referencia de reemplazo */}
              <Stack gap={2} className="vesper-forge-section vesper-cinema-section">
                <span class="vesper-forge-label vesper-cinema-label">1. Video Fuente (a intervenir)</span>
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*"
                  style={{ display: 'none' }}
                  onChange={handleVideoUpload}
                />
                <div
                  className={`vesper-forge-drop vesper-cinema-drop${baseVideo ? ' has-base' : ''}`}
                  onClick={() => videoInputRef.current?.click()}
                >
                  {baseVideo ? (
                    <ForgeReferenceRow
                      preview={<video src={baseVideo} muted playsInline preload="metadata" />}
                      label="Vídeo fuente cargado · clic para cambiar" />
                  ) : (
                    <ForgeReferenceEmpty title="+ Subir vídeo" description="Carga el vídeo fuente" />
                  )}
                </div>
              </Stack>

              <Stack gap={2} className="vesper-forge-section vesper-cinema-section">
                <Row justify="space-between" align="center">
                  <span class="vesper-forge-label vesper-cinema-label">2. Imagen de Reemplazo</span>
                  <Button size="xs" variant="ghost" onClick={importFromAtelier} title="Importar último render de Atelier">
                    ⚡ Desde Atelier
                  </Button>
                </Row>
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={handleImageUpload}
                />
                <div
                  className={`vesper-forge-drop vesper-cinema-drop${baseImage ? ' has-base' : ''}`}
                  onClick={() => imageInputRef.current?.click()}
                >
                  {baseImage ? (
                    <ForgeReferenceRow
                      preview={<img src={baseImage} alt="Referencia" />}
                      label="Imagen de reemplazo · clic para cambiar" />
                  ) : (
                    <ForgeReferenceEmpty title="+ Subir Imagen" description="Foto del nuevo sujeto" />
                  )}
                </div>
              </Stack>
            </>
          ) : (mode === 'i2v' || mode === 'v2v') ? (
            <Stack gap={2} className="vesper-forge-section vesper-cinema-section">
              <Row justify="space-between" align="center">
                <span class="vesper-forge-label vesper-cinema-label">
                  {mode === 'v2v' ? 'Video Fuente' : 'Imagen de Referencia'}
                </span>
                {mode === 'i2v' && (
                  <Button size="xs" variant="ghost" onClick={importFromAtelier} title="Importar último render de Atelier">
                    ⚡ Desde Atelier
                  </Button>
                )}
              </Row>

              <input
                ref={mode === 'v2v' ? videoInputRef : imageInputRef}
                type="file"
                accept={mode === 'v2v' ? 'video/*' : 'image/*'}
                style={{ display: 'none' }}
                onChange={mode === 'v2v' ? handleVideoUpload : handleImageUpload}
              />

              <div
                className={`vesper-forge-drop vesper-cinema-drop${baseImage || baseVideo ? ' has-base' : ''}`}
                onClick={() => (mode === 'v2v' ? videoInputRef.current?.click() : imageInputRef.current?.click())}
              >
                {baseImage && mode === 'i2v' ? (
                  <ForgeReferenceRow
                    preview={<img src={baseImage} alt="Imagen base" />}
                    label="Imagen cargada · clic para cambiar" />
                ) : baseVideo && mode === 'v2v' ? (
                  <ForgeReferenceRow
                    preview={<video src={baseVideo} muted playsInline preload="metadata" />}
                    label="Vídeo cargado · clic para cambiar" />
                ) : (
                  <ForgeReferenceEmpty
                    title={mode === 'v2v' ? '+ Subir vídeo' : '+ Subir Imagen'}
                    description={mode === 'v2v' ? 'Arrastra o sube un vídeo' : 'Arrastra una imagen de referencia'}
                  />
                )}
              </div>
            </Stack>
          ) : null}

          {/* Misma interfaz de dimensiones que Atelier; datos y backend independientes. */}
          <ForgeDimensions
            presets={VIDEO_PRESETS} aspect={selectedAspect}
            width={videoW} height={videoH}
            onAspectChange={setSelectedAspect}
            onDimensionChange={setVideoDimension}
            onWidthChange={w => setVideoDimension(w, videoH)}
            onHeightChange={h => setVideoDimension(videoW, h)}
          />

          {/* Cinema no utiliza CFG ni Steps de Atelier. Su parámetro
              operativo configurable aquí es la semilla de generación. */}
          <Stack gap={2} className="vesper-forge-section vesper-cinema-section">
            <span class="vesper-forge-label vesper-cinema-label">Procesamiento</span>
            <Row gap={2} align="center">
              <TypographyMuted style={{ fontSize: 11 }}>Frecuencia</TypographyMuted>
              <Spacer />
              <Badge variant="outline">24 FPS · fijo</Badge>
            </Row>
            <Row gap={2} align="center">
              <span style={{ minWidth: 54, fontSize: 11 }}>Semilla</span>
              <input
                type="number" min={0} step={1} max={4294967295}
                className="vesper-forge-seed-input"
                aria-label="Semilla de generación (vacío para aleatoria)"
                placeholder="Aleatoria"
                value={seedInput}
                onInput={(e: any) => setSeedInput(e.currentTarget.value)}
              />
              <Button size="xs" variant="ghost" onClick={() => setSeedInput('')}>Auto</Button>
            </Row>
            <TypographyMuted style={{ fontSize: 11 }}>
              Deja la semilla vacía para obtener una distinta en cada toma.
            </TypographyMuted>
          </Stack>

          {/* Estado y log, con el mismo formato de Atelier. */}
          <Stack gap={2} className="vesper-forge-section vesper-cinema-section">
            <span class="vesper-forge-label vesper-cinema-label">Estado</span>
            {log ? (
              <Alert tone={busy ? 'info' : log.startsWith('❌') ? 'err' : 'ok'}>
                {log.slice(0, 300)}
              </Alert>
            ) : (
              <TypographyMuted style={{ fontSize: 12 }}>Listo para filmar</TypographyMuted>
            )}
          </Stack>

          {/* Duración al final: selección rápida y ajuste fino.
              Mostrar el redondeo de cuadros real del flujo MiniMax H3. */}
          <Stack gap={2} className="vesper-forge-section vesper-cinema-section">
            <Row gap={2} align="center">
              <span class="vesper-forge-label vesper-cinema-label">Duración</span>
              <Spacer />
              <Badge variant="outline">{duration.toFixed(1)} s</Badge>
            </Row>
            <ToggleGroup value={String(duration)}
              onValueChange={(v: string | null) => v && setDuration(Number(v))}>
              <ToggleGroupItem value="3">3 s</ToggleGroupItem>
              <ToggleGroupItem value="5">5 s</ToggleGroupItem>
              <ToggleGroupItem value="6">6 s</ToggleGroupItem>
            </ToggleGroup>
            <ForgeSliderRow label="Tiempo" value={duration} unit=" s" min={2} max={6} step={0.5}
              axisWidth={54} onChange={setDuration} />
            <Row gap={2} align="center" className="vesper-forge-duration-summary">
              <span>{exactFrames} fotogramas · 24 FPS</span>
              <span>≈ {(exactFrames / 24).toFixed(2)} s reales</span>
            </Row>
            <TypographyMuted style={{ fontSize: 11 }}>
              MiniMax redondea la duración al siguiente bloque compatible de fotogramas.
            </TypographyMuted>
          </Stack>
        </Stack>

        {/* COLUMNA DERECHA: REPRODUCTOR DE VIDEO + PROMPT */}
        <Stack gap={2} grow className="vesper-cinema-main vesper-adaptive-content">
          {/* ESCENARIO DEL REPRODUCTOR DE VIDEO */}
          <Stack gap={0} grow className="vesper-cinema-stage">
            <div className="vesper-cinema-viewport">
              {cur ? (
                <div
                  className="vesper-cinema-player-card"
                  style={{
                    '--cinema-aspect': resolution.replace('x', ' / '),
                  } as any}
                >
                  <video
                    key={cur.url}
                    src={cur.url}
                    controls
                    autoPlay
                    loop
                    playsInline
                    className="vesper-cinema-video"
                  />

                  {/* Barra flotante de herramientas */}
                  <div className="vesper-cinema-toolbar">
                    <Button
                      size="xs"
                      variant="secondary"
                      icon="download"
                      onClick={downloadCurrent}
                      title="Descargar video MP4"
                    >
                      Descargar MP4
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      icon={copied ? 'check' : 'copy'}
                      onClick={copyPrompt}
                      title={copied ? '¡Copiado!' : 'Copiar prompt'}
                    />
                  </div>

                  {/* Badge informativo de resolución y duración */}
                  <div className="vesper-cinema-badge">
                    <span>{resolution} · {duration}s · 24fps</span>
                    {outputs.length > 1 && (
                      <span className="vesper-cinema-counter">
                        Toma {idx + 1} de {outputs.length}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia icon="play" />
                    <EmptyTitle>Sin tomas forjadas aún</EmptyTitle>
                  </EmptyHeader>
                  <TypographyMuted>
                    {mode === 't2v'
                      ? 'Escribe tu descripción cinematográfica y pulsa Forjar Video 🎬.'
                      : mode === 'i2v'
                      ? 'Carga una imagen de referencia, describe el movimiento deseado y forja la toma.'
                      : 'Carga un video de origen para transformarlo o inpaintar con MiniMax H3.'}
                  </TypographyMuted>
                </Empty>
              )}
            </div>

            {/* FILMSTRIP DE HISTORIAL */}
            {outputs.length > 0 && (
              <Row gap={2} align="center" className="vesper-cinema-stage-footer">
                <TypographyMuted style={{ fontSize: 11, minWidth: 60 }}>
                  Tomas ({outputs.length}):
                </TypographyMuted>
                <Row gap={2} scroll w="fill" className="vesper-cinema-history"
                  aria-label="Historial de videos">
                  {outputs.map((o, i) => (
                    <button type="button"
                      key={o.id || i}
                      className={`vesper-cinema-thumb${i === idx ? ' is-active' : ''}`}
                      onClick={() => setIdx(i)}
                      aria-pressed={i === idx}
                      aria-label={`Toma ${i + 1} de ${outputs.length}`}
                      title={`${o.label || `Toma ${i + 1}`}: ${o.prompt.slice(0, 40)}`}
                    >
                      <video src={o.url} muted
                        preload={Math.abs(i - idx) <= 2 ? 'metadata' : 'none'}
                        onMouseEnter={event => {
                          const video = event.currentTarget;
                          if (video.preload === 'none') { video.preload = 'metadata'; video.load(); }
                        }}
                      />
                      {o.favorite && <span className="vesper-cinema-thumb-star">★</span>}
                    </button>
                  ))}
                </Row>
              </Row>
            )}
            {cur && <Row gap={1} wrap align="center" className="vesper-cinema-take-actions">
              <Button size="xs" variant="ghost" onClick={() => useVideoFor(cur.url, 'v2v')}>Usar como V2V</Button>
              <Button size="xs" variant="ghost" onClick={() => useVideoFor(cur.url, 'inpaint')}>Usar en Inpaint</Button>
              <Button size="xs" variant="ghost" onClick={() => updateTake(cur.id, {favorite: !cur.favorite})}
                title={cur.favorite ? 'Quitar de favoritos' : 'Marcar favorita'}>{cur.favorite ? '★ Favorita' : '☆ Favorita'}</Button>
              <Button size="xs" variant="ghost" onClick={() => {
                const name = window.prompt('Nombre de la toma', cur.label || 'Toma ' + (idx + 1));
                if (name?.trim()) updateTake(cur.id, {label: name.trim().slice(0, 80)});
              }}>Renombrar</Button>
              <Button size="xs" variant="ghost" onClick={() => {
                setIdx(outputs.length);
                setOutputs([...outputs, {...cur, id: Date.now() + '_' + Math.random().toString(36).slice(2,7), at: Date.now(), label: (cur.label || 'Toma') + ' · copia' }]);
              }}>Duplicar</Button>
              <Button size="xs" variant="ghost" disabled={deletingVideo} onClick={removeTake(false)}>Quitar</Button>
              <Button size="xs" variant="ghost" disabled={deletingVideo || !cur.url.includes('vesper_cinema_')}
                onClick={removeTake(true)} title="Borrar el vídeo generado del servidor y del historial">Eliminar archivo</Button>
              {cur.label && <TypographyMuted style={{fontSize:10}}>{cur.label}</TypographyMuted>}
            </Row>}
          </Stack>

          <CinemaWorkbench outputUrl={cur?.url || null} sourceUrl={baseVideo}
            onUseVideo={useVideoFor} onUseFrame={useFrameFor} onUseClip={useClipForV2V}
            onNotice={setLog} />

        </Stack>
      </AdaptiveWorkspace>
    </Stack>
  );
}
export default Cinema;
