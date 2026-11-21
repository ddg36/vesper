// Vesper Atelier — nativo 100% tokens, contra /comfyui/atelier/generate real
import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { SimpleImage, ImageHistoryStrip } from '/ui/components/basics/image/Image.tsx';
import { Lightbox } from '/ui/components/basics/lightbox/Lightbox.tsx';
import '/ui/components/basics/image/image.css';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { AdaptiveWorkspace, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } from '/ui/components/basics/carousel/Carousel.tsx';
import { ForgeDimensions, ForgeSliderRow, ForgeReferenceRow, ForgeReferenceEmpty } from '../shared/ForgeOptions.tsx';
import { StudioMediaSwitch, type StudioMedium } from '../shared/StudioMediaSwitch.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { PromptComposer } from '/ui/components/basics/composer/PromptComposer.tsx';
import { PromptVoiceTranslate } from '../../../../shared/PromptVoiceTranslate.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { api, ApiError } from '../../../../api';
import { t } from '../../../../i18n';
import { familyOf } from '../../../ai-chat/scripts/characters/imagine.ts';
import { parseManagerLoraCode, type ActiveLora } from '../../scripts/lora-syntax.ts';
import { buildAtelierT2ILoraWorkflow, isAnimaDiffusionModel, prepareT2ILoras } from '../../scripts/t2i-lora-workflow.ts';
import { WorkflowImport } from '../comfyui/WorkflowImport.tsx';
import type { ImportedWorkflowSelection } from '../../scripts/workflow-import.ts';
import { imagesFromComfyHistory } from '../../scripts/comfyui-history.ts';
import './atelier.css';

const LS_BASE = 'vesper:atelier:base';
const LS_CINEMA_REF = 'vesper:cinema:reference_image';
const LS_PROMPT = 'vesper:atelier:prompt';
const LS_NEG_PROMPT = 'vesper:atelier:neg_prompt';
const LS_MASK = 'vesper:atelier:mask';
const LS_MODE = 'vesper:atelier:gen_mode';
const LS_CANVAS_TOOL = 'vesper:atelier:canvas_tool';
const LS_CANVAS_ENGINE = 'vesper:atelier:canvas_engine';
const LS_OUTPAINT = 'vesper:atelier:outpaint';
const SESSION_ATELIER_JOB = 'vesper:atelier:active_job';
const SESSION_ATELIER_QUEUE = 'vesper:atelier:pending_jobs';
const LS_LORAS = 'vesper:atelier:loras';
const LS_LORA_PROMPTS = 'vesper:atelier:lora_prompts';


// All presets stay within the custom W/H slider range and use multiples of 32
// for compatibility with ComfyUI latent dimensions. Names describe their use,
// while exact pixels remain visible rather than promising a device's native DPI.
const DIMENSION_PRESETS = [
  // Verticales: se agrupan por relación de aspecto, no por dispositivo.
  { name: 'Móvil · compacto', detail: '9:16', w: 576, h: 1024 },
  { name: 'Móvil · historia', detail: '9:16', w: 864, h: 1536 },
  { name: 'Vertical · compacto', detail: '2:3', w: 768, h: 1152 },
  { name: 'Móvil · fondo', detail: '2:3', w: 1024, h: 1536 },
  { name: 'Póster', detail: '2:3', w: 896, h: 1344 },
  { name: 'Retrato · compacto', detail: '7:10', w: 672, h: 960 },
  { name: 'Retrato', detail: '7:10', w: 896, h: 1280 },
  { name: 'Tablet · vertical', detail: '3:4', w: 768, h: 1024 },
  { name: 'Tablet · alta', detail: '3:4', w: 960, h: 1280 },
  { name: 'Tablet · máxima', detail: '3:4', w: 1152, h: 1536 },
  { name: 'Publicación · compacta', detail: '4:5', w: 640, h: 800 },
  { name: 'Publicación · media', detail: '4:5', w: 768, h: 960 },
  { name: 'Móvil · publicación', detail: '4:5', w: 896, h: 1120 },
  // Cuadrado.
  { name: 'Cuadrado · compacto', detail: '1:1', w: 512, h: 512 },
  { name: 'Cuadrado · medio', detail: '1:1', w: 768, h: 768 },
  { name: 'Cuadrado', detail: '1:1', w: 1024, h: 1024 },
  { name: 'Cuadrado · grande', detail: '1:1', w: 1280, h: 1280 },
  { name: 'Cuadrado · máximo', detail: '1:1', w: 1536, h: 1536 },
  // Horizontales: variantes con el mismo aspecto aparecen juntas.
  { name: 'Tablet · compacta', detail: '4:3', w: 768, h: 576 },
  { name: 'Tablet · horizontal', detail: '4:3', w: 1024, h: 768 },
  { name: 'Tablet · ancha', detail: '4:3', w: 1280, h: 960 },
  { name: 'Paisaje · compacto', detail: '10:7', w: 960, h: 672 },
  { name: 'Paisaje', detail: '10:7', w: 1280, h: 896 },
  { name: 'Foto · compacta', detail: '3:2', w: 768, h: 512 },
  { name: 'Foto · media', detail: '3:2', w: 1152, h: 768 },
  { name: 'Escritorio · foto', detail: '3:2', w: 1536, h: 1024 },
  { name: 'Escritorio · pantalla', detail: '16:9', w: 1536, h: 864 },
  { name: 'Presentación', detail: '16:9', w: 1024, h: 576 },
  { name: 'Banner · compacto', detail: '16:7', w: 1024, h: 448 },
  { name: 'Banner panorámico', detail: '16:7', w: 1536, h: 672 },
] as const;


type GenMode = 't2i' | 'i2i' | 'canvas';
type CanvasTool = 'edit' | 'inpaint' | 'outpaint';
type CanvasEngine = 'qwen' | 'sdxl';
type VImage = { url: string; id: string; prompt: string; at: number };
type AtelierJob = { pid: string; prompt: string; startedAt: number };

function pendingAtelierJobs(): AtelierJob[] {
  try {
    const raw = localStorage.getItem(SESSION_ATELIER_QUEUE);
    const legacy = localStorage.getItem(SESSION_ATELIER_JOB) || sessionStorage.getItem(SESSION_ATELIER_JOB);
    const saved = raw ? JSON.parse(raw) : legacy ? [JSON.parse(legacy)] : [];
    const valid = (Array.isArray(saved) ? saved : []).filter((job: AtelierJob) =>
      typeof job?.pid === 'string' && !!job.pid &&
      typeof job.startedAt === 'number' && Date.now() - job.startedAt < 24 * 60 * 60 * 1000);
    localStorage.removeItem(SESSION_ATELIER_JOB);
    sessionStorage.removeItem(SESSION_ATELIER_JOB);
    return valid;
  } catch { return []; }
}

function loadLS<T>(k: string, f: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : f;
  } catch {
    return f;
  }
}

interface ModelOption {
  value: string;
  label: string;
  kind?: string;
}

interface ModelGroup {
  name: string;
  models: ModelOption[];
}

function groupAtelierModels(
  checkpoints: string[],
  diffusionModels: string[]
): ModelGroup[] {
  const clean = (m: string) => {
    const filename = m.slice(m.lastIndexOf('/') + 1);
    return filename.replace(/\.(safetensors|ckpt|gguf)$/i, '');
  };

  const pony: ModelOption[] = [];
  const illustrious: ModelOption[] = [];
  const anima: ModelOption[] = [];
  const qwen: ModelOption[] = [];
  const others: ModelOption[] = [];

  const add = (m: string, isDiff: boolean) => {
    const l = m.toLowerCase();
    const item: ModelOption = {
      value: m,
      label: clean(m),
      kind: isDiff ? 'Diffusion' : undefined,
    };
    if (isAnimaDiffusionModel(l) && isDiff) {
      anima.push(item);
    } else if (/pony/i.test(l)) {
      pony.push(item);
    } else if (/illustrious|illustcomix|equinox|noob|nova/i.test(l)) {
      illustrious.push(item);
    } else if (/qwen/i.test(l)) {
      qwen.push(item);
    } else {
      others.push(item);
    }
  };

  checkpoints.forEach((m) => add(m, false));
  diffusionModels.forEach((m) => add(m, true));

  const groups: ModelGroup[] = [];
  if (pony.length) groups.push({ name: '🐎 Pony XL (SDXL)', models: pony });
  if (illustrious.length) groups.push({ name: '✨ Illustrious (SDXL)', models: illustrious });
  if (anima.length) groups.push({ name: '🌸 Anima Diffusion', models: anima });
  if (qwen.length) groups.push({ name: '🧠 Qwen Image 2.1', models: qwen });
  if (others.length) groups.push({ name: '📦 Otros Checkpoints', models: others });
  return groups;
}

function CanvasInk({
  base,
  baseOp,
  maskOp,
  brush,
  enabled,
  W,
  H,
  onMask,
}: {
  base: string | null;
  baseOp: number;
  maskOp: number;
  brush: number;
  enabled: boolean;
  W: number;
  H: number;
  onMask: (d: string) => void;
}) {
  const baseC = useRef<HTMLCanvasElement>(null);
  const inkC = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);

  useEffect(() => {
    if (!base || !baseC.current) return;
    const img = new Image();
    img.onload = () => {
      const c = baseC.current!;
      c.width = img.width;
      c.height = img.height;
      const x = c.getContext('2d')!;
      x.clearRect(0, 0, c.width, c.height);
      x.globalAlpha = baseOp;
      x.drawImage(img, 0, 0);
      const ink = inkC.current;
      if (ink) {
        ink.width = c.width;
        ink.height = c.height;
        const ic = ink.getContext('2d')!;
        ic.clearRect(0, 0, ink.width, ink.height);
      }
      const saved = localStorage.getItem(LS_MASK);
      if (saved && inkC.current) {
        const mImg = new Image();
        mImg.onload = () => {
          inkC.current!.getContext('2d')!.drawImage(mImg, 0, 0, inkC.current!.width, inkC.current!.height);
          onMask(saved);
        };
        mImg.src = saved;
      } else onMask('');
    };
    img.src = base;
  }, [base]);

  useEffect(() => {
    if (!base || !baseC.current) return;
    const c = baseC.current!;
    const ctx = c.getContext('2d')!;
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.globalAlpha = baseOp;
      ctx.drawImage(img, 0, 0);
    };
    img.src = base;
  }, [baseOp]);

  const pt = (e: PointerEvent) => {
    const c = inkC.current!;
    const r = c.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * (c.width / r.width),
      y: (e.clientY - r.top) * (c.height / r.height),
    };
  };

  const down = (e: PointerEvent) => {
    const c = inkC.current!;
    if (!c) return;
    drawing.current = true;
    c.setPointerCapture(e.pointerId);
    const { x, y } = pt(e);
    const ctx = c.getContext('2d')!;
    ctx.globalAlpha = maskOp;
    ctx.fillStyle = '#ff3b7a';
    ctx.beginPath();
    ctx.arc(x, y, brush / 2, 0, Math.PI * 2);
    ctx.fill();
  };

  const move = (e: PointerEvent) => {
    if (!drawing.current) return;
    const { x, y } = pt(e);
    const ctx = inkC.current!.getContext('2d')!;
    ctx.globalAlpha = maskOp;
    ctx.fillStyle = '#ff3b7a';
    ctx.beginPath();
    ctx.arc(x, y, brush / 2, 0, Math.PI * 2);
    ctx.fill();
  };

  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const c = inkC.current!;
    const d = c.toDataURL('image/png');
    onMask(d);
    try { localStorage.setItem(LS_MASK, d); } catch {}
  };

  const clear = () => {
    const c = inkC.current!;
    c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    onMask('');
    try { localStorage.removeItem(LS_MASK); } catch {}
  };

  return (
    <div class="vesper-atelier-preview" style={{ '--atelier-aspect': `${W}/${H}` } as any}>
      {!base && (
        <div class="vesper-atelier-preview-empty">
          <Stack gap={1} align="center">
            <TypographyMuted style={{ fontWeight: 600 }}>Lienzo en blanco</TypographyMuted>
            <TypographyMuted style={{ fontSize: 11 }}>Puedes generar desde el prompt o pintar una máscara. No necesitas subir una imagen.</TypographyMuted>
          </Stack>
        </div>
      )}
      <canvas ref={baseC} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} width={W} height={H} />
      <canvas
        ref={inkC}
        width={W}
        height={H}
        style={{ position: 'absolute', inset: 0, width: '100%', height: '100%',
          cursor: enabled ? 'crosshair' : 'default', touchAction: 'none',
          pointerEvents: enabled ? 'auto' : 'none', opacity: enabled ? 1 : 0 }}
        onPointerDown={down as any}
        onPointerMove={move as any}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <div style={{ position: 'absolute', top: 8, right: 8 }}>
        {enabled && <Button size="xs" variant="secondary" icon="close" onClick={clear}>Limpiar trazos</Button>}
      </div>
    </div>
  );
}

export function Atelier({ incomingImage, onMediaChange }: {
  incomingImage?: { src: string; at: number } | null;
  onMediaChange?: (medium: StudioMedium) => void;
} = {}) {
  const [genMode, setGenMode] = useState<GenMode>(() => {
    try {
      return (localStorage.getItem(LS_MODE) as GenMode) || 't2i';
    } catch {
      return 't2i';
    }
  });

  const [prompt, setPrompt] = useState(() => {
    try {
      return localStorage.getItem(LS_PROMPT) || '1girl, redhead, pink eyes, kawaii dress, score_9, illustrious, ultra detailed';
    } catch {
      return '';
    }
  });

  const [negPrompt, setNegPrompt] = useState(() => {
    try {
      return localStorage.getItem(LS_NEG_PROMPT) || 'low quality, blurry, bad anatomy, worst quality';
    } catch {
      return 'low quality, blurry, bad anatomy, worst quality';
    }
  });

  const [importedWorkflow, setImportedWorkflow] = useState<ImportedWorkflowSelection | null>(null);
  const importedWorkflowRef = useRef<ImportedWorkflowSelection | null>(null);
  const [promptTab, setPromptTab] = useState<'pos' | 'neg'>('pos');
  const [viewTab, setViewTab] = useState<'canvas' | 'result'>('result');
  const [loraManagerOpen, setLoraManagerOpen] = useState(false);
  const [loraManagerUrl, setLoraManagerUrl] = useState('');
  const [loraManagerError, setLoraManagerError] = useState('');
  const loraManagerFrame = useRef<HTMLIFrameElement>(null);

  const [base, setBase] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LS_BASE);
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (!incomingImage?.src) return;
    setBase(incomingImage.src);
    setGenMode('i2i');
    setViewTab('result');
    // Never auto-generate or replace the person's existing prompt.
  }, [incomingImage?.at]);

  const [canvasTool, setCanvasTool] = useState<CanvasTool>(() => {
    try { return (localStorage.getItem(LS_CANVAS_TOOL) as CanvasTool) || 'inpaint'; }
    catch { return 'inpaint'; }
  });
  useEffect(() => {
    const receive = (event: Event) => {
      const detail = (event as CustomEvent<{ domain: string; workflow: string; text: string; negative_text?: string }>).detail;
      if (detail?.domain !== 'atelier') return;
      setPrompt(detail.text);
      if (detail.negative_text) setNegPrompt(detail.negative_text);
      if (detail.workflow === 'i2i' || detail.workflow === 't2i') setGenMode(detail.workflow);
      else if (detail.workflow === 'inpaint' || detail.workflow === 'outpaint') {
        setGenMode('canvas'); setCanvasTool(detail.workflow);
      }
    };
    window.addEventListener('vesper:prompt-apply', receive);
    return () => window.removeEventListener('vesper:prompt-apply', receive);
  }, []);

  const [canvasEngine, setCanvasEngine] = useState<CanvasEngine>(() => {
    try { return (localStorage.getItem(LS_CANVAS_ENGINE) as CanvasEngine) || 'qwen'; }
    catch { return 'qwen'; }
  });
  const [outpaintSides, setOutpaintSides] = useState(() => loadLS(LS_OUTPAINT, {
    left: 128, right: 128, top: 64, bottom: 64, feather: 24,
  }));
  useEffect(() => {
    try {
      localStorage.setItem(LS_CANVAS_TOOL, canvasTool);
      localStorage.setItem(LS_CANVAS_ENGINE, canvasEngine);
    } catch {}
  }, [canvasTool, canvasEngine]);
  useEffect(() => {
    try { localStorage.setItem(LS_OUTPAINT, JSON.stringify(outpaintSides)); } catch {}
  }, [outpaintSides]);

  const [baseOp, setBaseOp] = useState(1.0);
  const [maskOp, setMaskOp] = useState(0.55);
  const [denoise, setDenoise] = useState(1.0);
  // Qwen Image Edit 2.1 operates with a fully opaque reference and full
  // denoising. Keep the editable values available for non-Qwen/SDXL modes.
  const qwenImageEdit = genMode === 'i2i' || (genMode === 'canvas' &&
    (canvasEngine === 'qwen' || canvasTool === 'edit' || canvasTool === 'outpaint'));
  const effectiveBaseOp = qwenImageEdit ? 1.0 : baseOp;
  const effectiveDenoise = qwenImageEdit ? 1.0 : denoise;
  const [brush, setBrush] = useState(42);
  const [mask, setMask] = useState(() => {
    try {
      return localStorage.getItem(LS_MASK) || '';
    } catch {
      return '';
    }
  });

  const [W, setW] = useState(896);
  const [H, setH] = useState(1280);
  const [selectedAspect, setSelectedAspect] = useState('7:10');
  const selectDimension = (w: number, h: number) => { setW(w); setH(h); };
  const [cfg, setCfg] = useState(6.5);
  const [qwenCfg, setQwenCfg] = useState(1.0);
  const effectiveCfg = genMode === 'i2i' || (genMode === 'canvas' && (canvasEngine === 'qwen' || canvasTool === 'outpaint'))
    ? qwenCfg : cfg;
  const [steps, setSteps] = useState(28);

  // ComfyUI is authoritative for output history. Never show another backend's old browser cache.
  const [outs, setOuts] = useState<VImage[]>([]);
  const [historyState, setHistoryState] = useState<'loading' | 'ready' | 'offline' | 'error'>('loading');
  const historyRequest = useRef(0);
  const [deletingImage, setDeletingImage] = useState<string | null>(null);
  const [idx, setIdx] = useState(0);
  const cur = outs[idx] ?? outs[outs.length - 1];
  // Sync against the currently configured backend, never the browser's legacy image cache.
  const refreshHistory = async () => {
    const request = ++historyRequest.current;
    try {
      const status = await api<{ url: string; reachable: boolean }>('/comfyui/status');
      if (request !== historyRequest.current) return;
      if (!status.reachable || !status.url) {
        setOuts([]);
        setIdx(0);
        setHistoryState('offline');
        return;
      }
      const history = await api<Record<string, unknown>>('/comfyui/outputs');
      if (request !== historyRequest.current) return;
      const images = imagesFromComfyHistory(history);
      setOuts(images);
      setIdx(images.length ? images.length - 1 : 0);
      setHistoryState('ready');
    } catch {
      if (request !== historyRequest.current) return;
      setOuts([]);
      setIdx(0);
      setHistoryState('error');
    }
  };
  useEffect(() => {
    void refreshHistory();
    const visible = () => { if (!document.hidden) void refreshHistory(); };
    window.addEventListener('focus', visible);
    window.addEventListener('vesper:comfyui-settings-updated', visible);
    document.addEventListener('visibilitychange', visible);
    const refreshTimer = window.setInterval(visible, 45000);
    return () => {
      historyRequest.current++;
      window.clearInterval(refreshTimer);
      window.removeEventListener('focus', visible);
      window.removeEventListener('vesper:comfyui-settings-updated', visible);
      document.removeEventListener('visibilitychange', visible);
    };
  }, []);

  const showCanvas = genMode === 'canvas' && viewTab === 'canvas';

  const [curDim, setCurDim] = useState<{ w: number; h: number } | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  useEffect(() => {
    setCurDim(null);
  }, [cur?.url]);

  const downloadCurrent = (e?: any) => {
    e?.stopPropagation();
    if (!cur?.url) return;
    const a = document.createElement('a');
    a.href = cur.url;
    a.download = `atelier_${Date.now()}.png`;
    a.click();
  };

  const copyPrompt = (e?: any) => {
    e?.stopPropagation();
    if (!cur?.prompt) return;
    try {
      navigator.clipboard?.writeText(cur.prompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {}
  };

  const shareWithCinema = (url: string, open: boolean) => {
    try { localStorage.setItem(LS_CINEMA_REF, url); } catch {}
    window.dispatchEvent(new CustomEvent('vesper:atelier-to-cinema', {
      detail: { url, open },
    }));
  };

  const removeImage = async () => {
    const image = cur;
    if (!image || deletingImage) return;
    if (!window.confirm('¿Eliminar permanentemente esta imagen del historial y del disco de ComfyUI? No se puede deshacer.')) return;
    setDeletingImage(image.url);
    try {
      // Do not remove the history entry until ComfyUI's file is gone.
      await api('/comfyui/atelier/delete-output', { url: image.url }, 'POST');
      const next = outs.filter(item => item.url !== image.url);
      setOuts(next);
      setIdx(Math.min(idx, Math.max(0, next.length - 1)));
      if (base === image.url) {
        setBase(null);
        setMask('');
        try { localStorage.removeItem(LS_BASE); localStorage.removeItem(LS_MASK); } catch {}
      }
      if (localStorage.getItem(LS_CINEMA_REF) === image.url) {
        localStorage.removeItem(LS_CINEMA_REF);
      }
      window.dispatchEvent(new CustomEvent('vesper:atelier-image-deleted', {
        detail: { url: image.url },
      }));
      if (next.length === 0) setViewTab('canvas');
      setLog('✓ Imagen eliminada del historial y del disco de ComfyUI');
    } catch (error: any) {
      setLog('❌ No se pudo eliminar la imagen: ' +
        (error?.detail || error?.code || error?.message || String(error)));
    } finally {
      setDeletingImage(null);
    }
  };

  const useAsBase = (e?: any) => {
    e?.stopPropagation();
    if (!cur?.url) return;
    setBase(cur.url);
    setGenMode('i2i');
    shareWithCinema(cur.url, false);
    setLog('✓ Imagen como base de Atelier y referencia de Cinema I2V');
    scheduleReset(4000);
  };

  const animateInCinema = (e?: any) => {
    e?.stopPropagation();
    const url = cur?.url || base;
    if (url) shareWithCinema(url, true);
  };

  // Keep ALL prompt IDs across reloads. Each ComfyUI prompt is an independent
  // queue item: another Ctrl+Enter must never replace or orphan it.
  const queuedJobs = useRef<AtelierJob[] | null>(null);
  if (queuedJobs.current === null) queuedJobs.current = pendingAtelierJobs();
  const submissions = useRef(0);
  const [queueCount, setQueueCount] = useState(queuedJobs.current.length);
  const [busy, setBusy] = useState(queuedJobs.current.length > 0);
  const [log, setLog] = useState(queuedJobs.current.length ? 'Recuperando cola de ComfyUI…' : '');
  const [genState, setGenState] = useState<'idle' | 'working' | 'success' | 'error'>(
    queuedJobs.current.length ? 'working' : 'idle'
  );
  const [progressPct, setProgressPct] = useState(queuedJobs.current.length ? 3 : 0);
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('vesper:comfyui-job-progress', {
      detail: { area: 'atelier', busy, percent: progressPct }
    }));
  }, [busy, progressPct]);

  const resetTimerRef = useRef<any>(null);
  const mounted = useRef(true);
  const refreshQueueState = () => {
    const jobs = queuedJobs.current || [];
    try { localStorage.setItem(SESSION_ATELIER_QUEUE, JSON.stringify(jobs)); } catch {}
    setQueueCount(jobs.length);
    const isActive = jobs.length > 0 || submissions.current > 0;
    setBusy(isActive);
    if (isActive) setGenState('working');
    return jobs.length;
  };
  const finishJob = (pid: string) => {
    if (!(queuedJobs.current || []).some(job => job.pid === pid)) return queuedJobs.current?.length || 0;
    queuedJobs.current = (queuedJobs.current || []).filter(job => job.pid !== pid);
    return refreshQueueState();
  };

  const scheduleReset = (delay = 5000) => {
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    resetTimerRef.current = setTimeout(() => {
      if (!(queuedJobs.current?.length || 0) && submissions.current === 0) setGenState('idle');
    }, delay);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    };
  }, []);

  // Separate server power from I2I readiness: a running ComfyUI may still
  // be missing its Qwen model files or TextEncodeQwenImage21 node.
  const [i2iStatus, setI2iStatus] = useState<{ ready: boolean; reachable: boolean; error?: string } | null>(null);
  useEffect(() => {
    if (genMode !== 'i2i') { setI2iStatus(null); return; }
    let mounted = true;
    api<{ ready: boolean; reachable: boolean; error?: string }>('/comfyui/atelier/i2i-status')
      .then(status => { if (mounted) setI2iStatus(status); }, () => {
        if (mounted) setI2iStatus({ ready: false, reachable: true, error: 'status_unavailable' });
      });
    return () => { mounted = false; };
  }, [genMode]);

  const [model, setModel] = useState('');
  const [modelGroups, setModelGroups] = useState<ModelGroup[]>([]);
  const [allModels, setAllModels] = useState<string[]>([]);
  const [availableLoras, setAvailableLoras] = useState<string[]>([]);
  const [loras, setLoras] = useState<ActiveLora[]>(() =>
    loadLS<ActiveLora[]>(LS_LORAS, []).filter(item =>
      item && typeof item.name === 'string' && typeof item.strength === 'number'));
  const [selectedLoraName, setSelectedLoraName] = useState('');
  const selectedLora = loras.find(item => item.name === selectedLoraName) || loras[0] || null;
  // Each LoRA has its own editable activation/custom prompt, distinct from
  // the manual prompt. LoRA Manager's trainedWords initialize it once.
  const [loraPrompts, setLoraPrompts] = useState<Record<string, string>>(() =>
    loadLS<Record<string, string>>(LS_LORA_PROMPTS, {}));
  const [loraBaseModels, setLoraBaseModels] = useState<Record<string, string>>({});
  const loraPromptPending = useRef(new Set<string>());
  useEffect(() => {
    api<any>('/ai-chat/roleplay').then(
      (r) => {
        if (r.images?.comfy_model) setModel(r.images.comfy_model);
      },
      () => {}
    );
    api<{ checkpoints?: string[]; diffusion_models?: string[]; loras?: string[] }>('/comfyui/atelier/models')
      .then((res) => {
        const ckpts = res.checkpoints || [];
        const diffs = res.diffusion_models || [];
        const combined = [...ckpts, ...diffs];
        setAllModels(combined);
        setModelGroups(groupAtelierModels(ckpts, diffs));
        if (res.loras?.length) setAvailableLoras(res.loras);
        else api<{ loras?: string[] }>('/comfyui/atelier/loras').then(
          catalogue => setAvailableLoras(catalogue.loras || []),
          () => {}
        );
        setModel((prev) => {
          if (importedWorkflowRef.current) return prev;
          if (prev && combined.includes(prev)) return prev;
          const def = combined.find((m) => m.toLowerCase().includes('pony')) || combined[0] || '';
          return def;
        });
      })
      .catch(() => {
        api<{ models: string[] }>('/ai-chat/images/models').then(
          (r) => {
            const list = r.models || [];
            setAllModels(list);
            setModelGroups(groupAtelierModels(list, []));
          },
          () => {}
        );
      });
  }, []);

  useEffect(() => {
    if (model) {
      try { localStorage.setItem('vesper:atelier:model', model); } catch {}
    }
  }, [model]);

  const pickModel = (m: string) => {
    setModel(m);
    if (!importedWorkflowRef.current) api('/ai-chat/roleplay', { images: { comfy_model: m } }, 'PUT').catch(() => {});
  };
  const addLora = (name: string) => {
    if (!name) return;
    setSelectedLoraName(name);
    if (loras.some(l => l.name === name)) return;
    setLoras(previous => [...previous, { name, strength: 0.8, clipStrength: 1 }]);
  };
  const updateLora = (name: string, strength: number) =>
    setLoras(previous => previous.map(l => l.name === name ? { ...l, strength } : l));
  const updateLoraClip = (name: string, clipStrength: number) =>
    setLoras(previous => previous.map(l => l.name === name ? { ...l, clipStrength } : l));
  const removeLora = (name: string) => {
    setLoras(previous => previous.filter(l => l.name !== name));
    if (selectedLoraName === name) setSelectedLoraName('');
  };
  useEffect(() => {
    try { localStorage.setItem(LS_LORAS, JSON.stringify(loras)); } catch {}
  }, [loras]);
  useEffect(() => {
    try { localStorage.setItem(LS_LORA_PROMPTS, JSON.stringify(loraPrompts)); } catch {}
  }, [loraPrompts]);
  useEffect(() => {
    if (genMode !== 't2i') return;
    for (const item of loras) {
      const name = item.name;
      if (Object.prototype.hasOwnProperty.call(loraPrompts, name) || loraPromptPending.current.has(name)) continue;
      loraPromptPending.current.add(name);
      api<{ prompt?: string; base_model?: string }>('/comfyui/atelier/lora-prompt?name=' + encodeURIComponent(name))
        .then(metadata => {
          setLoraPrompts(previous => Object.prototype.hasOwnProperty.call(previous, name)
            ? previous : { ...previous, [name]: metadata.prompt || '' });
          if (metadata.base_model) setLoraBaseModels(previous => ({ ...previous, [name]: metadata.base_model! }));
        })
        .catch(() => {
          // A missing metadata record must never manufacture trigger words.
          setLoraPrompts(previous => Object.prototype.hasOwnProperty.call(previous, name)
            ? previous : { ...previous, [name]: '' });
        })
        .finally(() => loraPromptPending.current.delete(name));
    }
  }, [genMode, loras, loraPrompts]);

  // The original LoRA Manager discovers a virtual Atelier receiver through
  // get-registry and sends through update-lora-code. The scoped bridge waits
  // for this acknowledgement before reporting success to its Send button.
  useEffect(() => {
    if (genMode !== 't2i' || !loraManagerOpen || !loraManagerUrl) return;
    const channel = 'vesper.atelier.lora-manager';
    const onSend = async (event: MessageEvent) => {
      if (event.origin !== window.location.origin ||
          event.source !== loraManagerFrame.current?.contentWindow) return;
      const message = event.data;
      if (message?.channel !== channel || message.kind !== 'send' ||
          typeof message.id !== 'string' || typeof message.lora_code !== 'string') return;
      let success = false;
      try {
        let installed = availableLoras;
        let incoming = parseManagerLoraCode(message.lora_code, installed);
        const count = [...message.lora_code.matchAll(/<lora:[^>]*>/gi)].length;
        if (count > incoming.length) {
          const catalogue = await api<{ loras?: string[] }>('/comfyui/atelier/loras');
          installed = catalogue?.loras || installed;
          incoming = parseManagerLoraCode(message.lora_code, installed);
          if (installed.length) setAvailableLoras(installed);
        }
        if (incoming.length > 0 && incoming.length === count) {
          setSelectedLoraName(incoming[incoming.length - 1].name);
          setLoras(previous => {
            if (message.mode === 'replace') return incoming;
            const next = [...previous];
            for (const item of incoming) {
              const index = next.findIndex(existing => existing.name === item.name);
              if (index >= 0) next[index] = item;
              else next.push(item);
            }
            return next;
          });
          setLog(t('atelier.lora_import_success', { count: incoming.length }));
          success = true;
        } else {
          setLog(t('atelier.lora_import_invalid'));
        }
      } catch {
        setLog(t('atelier.lora_import_invalid'));
      } finally {
        if (event.source && 'postMessage' in event.source) {
          (event.source as Window).postMessage({
            channel, kind: 'ack', id: message.id, success,
          }, event.origin);
        }
      }
    };
    window.addEventListener('message', onSend);
    return () => window.removeEventListener('message', onSend);
  }, [genMode, loraManagerOpen, loraManagerUrl, availableLoras]);

  useEffect(() => {
    try { localStorage.setItem(LS_MODE, genMode); } catch {}
  }, [genMode]);

  useEffect(() => {
    try { localStorage.setItem(LS_PROMPT, prompt); } catch {}
  }, [prompt]);

  useEffect(() => {
    try { localStorage.setItem(LS_NEG_PROMPT, negPrompt); } catch {}
  }, [negPrompt]);

  useEffect(() => {
    try {
      if (base) localStorage.setItem(LS_BASE, base);
      else localStorage.removeItem(LS_BASE);
    } catch {}
  }, [base]);

  // Reuse a Cinema video frame as the live I2I input in Atelier.
  useEffect(() => {
    const receiveFrame = (event: Event) => {
      const url = (event as CustomEvent<{url?: string}>).detail?.url;
      if (!url || !(url.startsWith('data:image/') || url.startsWith('/api/comfyui/view?'))) return;
      setBase(url);
      setMask('');
      setGenMode('i2i');
      setLog('✓ Fotograma de Cinema listo para editar con Qwen Image 2.1');
    };
    window.addEventListener('vesper:cinema-to-atelier', receiveFrame);
    return () => window.removeEventListener('vesper:cinema-to-atelier', receiveFrame);
  }, []);

  useEffect(() => {
    if (idx >= outs.length) setIdx(Math.max(0, outs.length - 1));
  }, [outs.length]);

  const addOutputs = (newUrls: string[], originalPrompt = prompt) => {
    if (!newUrls.length) return;
    const newItems: VImage[] = newUrls.map((url) => ({
      url,
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      prompt: originalPrompt,
      at: Date.now(),
    }));
    // Temporary optimistic display; the next backend sync reconciles authoritative history.
    setOuts(previous => {
      const known = new Set(previous.map(item => item.url));
      const next = [...previous, ...newItems.filter(item => !known.has(item.url))];
      setIdx(next.length - 1);
      return next;
    });
    setViewTab('result');
  };

  const pollHistory = async (pid: string, tries = 0) => {
    if (!mounted.current || !(queuedJobs.current || []).some(job => job.pid === pid)) return;
    try {
      const data: any = await api(`/comfyui/history/${pid}`);
      if (!mounted.current) return;
      const job = (queuedJobs.current || []).find(item => item.pid === pid);
      if (!job) return;
      const entry = data?.[pid] ?? data;
      if (entry?.status?.status_str === 'error') {
        const messages = entry?.status?.messages || [];
        const failure = [...messages].reverse().find((m: any) => m?.[0] === 'execution_error')?.[1];
        const remaining = finishJob(pid);
        if (!remaining && !submissions.current) setGenState('error');
        setLog(`❌ ${failure?.exception_message || failure?.exception_type || 'Error en ComfyUI'} · ${remaining} en cola`);
        if (!remaining) scheduleReset(5000);
        return;
      }
      const urls: string[] = [];
      if (Array.isArray(data?.images)) {
        for (const url of data.images) if (typeof url === 'string') {
          urls.push(url.startsWith('http') ? url
            : `/api/comfyui/view?${url.includes('filename=') ? url : `filename=${encodeURIComponent(url)}`}`);
        }
      }
      if (!urls.length && entry?.outputs) {
        for (const output of Object.values(entry.outputs as Record<string, any>)) {
          for (const image of (output as any)?.images || []) {
            urls.push(`/api/comfyui/view?filename=${encodeURIComponent(image.filename)}&subfolder=${encodeURIComponent(image.subfolder || '')}&type=${encodeURIComponent(image.type || 'output')}`);
          }
        }
      }
      if (urls.length) {
        addOutputs(urls, job.prompt);
        void refreshHistory();
        const remaining = finishJob(pid);
        setProgressPct(remaining ? 5 : 100);
        if (!remaining && !submissions.current) { setGenState('success'); scheduleReset(5000); }
        setLog(`✓ ${urls.length} imagen(es) generadas · ${remaining} en cola`);
        return;
      }
      if (entry?.status?.status_str === 'success') {
        const remaining = finishJob(pid);
        if (!remaining && !submissions.current) setGenState('error');
        setLog(`❌ ComfyUI terminó sin imágenes · ${remaining} en cola`);
        return;
      }
      if (tries % 4 === 0) {
        setProgressPct(prev => Math.min(92, Math.max(prev, 5 + Math.floor(tries / 4))));
        setLog(`ComfyUI: ${queuedJobs.current?.length || 0} trabajo(s) en cola`);
      }
      setTimeout(() => pollHistory(pid, tries + 1), tries > 1800 ? 10000 : 1200);
    } catch (e: any) {
      if (mounted.current && (queuedJobs.current || []).some(job => job.pid === pid)) {
        if (tries % 5 === 0) setLog(`ComfyUI: reintentando ${pid.slice(0, 8)} · ${e?.code || e?.message || ''}`);
        setTimeout(() => pollHistory(pid, tries + 1), 2000);
      }
    }
  };

  useEffect(() => {
    for (const job of queuedJobs.current || []) pollHistory(job.pid);
  }, []);

  const openLoraManager = async (retry = false) => {
    if (loraManagerOpen && !retry) { setLoraManagerOpen(false); return; }
    setLoraManagerOpen(true);
    setLoraManagerError('');
    setLoraManagerUrl('');
    try {
      const status = await api<{ url: string; reachable: boolean }>('/comfyui/status');
      if (!status?.url) throw new Error('Missing ComfyUI address');
      if (!status.reachable) throw new Error('ComfyUI is unavailable');
      const destination = new URL('/loras', status.url);
      if (!/^https?:$/.test(destination.protocol)) throw new Error('Invalid ComfyUI address');
      // Avoid a cached Vesper index page from an older release at this URL.
      setLoraManagerUrl('/api/comfyui/atelier/manager/loras?bridge=' + Date.now());
    } catch {
      setLoraManagerError(t('atelier.lora_manager_unavailable'));
    }
  };

  const forge = async () => {
    if (importedWorkflow && genMode === 't2i' && !importedWorkflow.inspection.can_generate) {
      setLog(t('comfyui.workflows.binding_blocked'));
      setGenState('error');
      scheduleReset(5000);
      return;
    }
    if (genMode === 'i2i' && !base) {
      setGenState('error');
      scheduleReset(5000);
      setLog('❌ Se requiere una imagen base para Image-to-Image (I2I). Carga una imagen base en el panel lateral o usa una del historial.');
      return;
    }
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
    submissions.current += 1;
    refreshQueueState();
    setProgressPct(3);
    setLog(`Enviando trabajo a ComfyUI · ${queuedJobs.current?.length || 0} en cola`);

    const clientId = `atelier_${Date.now()}`;
    try {
      const isCanvas = genMode === 'canvas';
      const isOutpaint = isCanvas && canvasTool === 'outpaint';
      const hasCanvasMask = isCanvas && canvasTool === 'inpaint' && !!mask;
      // A blank canvas does not need an uploaded reference. If it contains
      // painted strokes, make an empty white base at the selected dimensions;
      // the strokes become an inpaint mask over that base.
      let canvasBase = base || (isOutpaint ? cur?.url || null : null);
      if (isOutpaint && !canvasBase) {
        throw new Error('Selecciona una imagen base para ampliar sus bordes con Outpaint.');
      }
      if (hasCanvasMask && !canvasBase) {
        const blank = document.createElement('canvas');
        blank.width = W;
        blank.height = H;
        const ctx = blank.getContext('2d');
        if (!ctx) throw new Error('Canvas 2D is unavailable');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, W, H);
        canvasBase = blank.toDataURL('image/png');
      }
      let effectiveModel = model;
      if (hasCanvasMask && canvasEngine === 'sdxl') {
        if (!effectiveModel || /qwen/i.test(effectiveModel) || isAnimaDiffusionModel(effectiveModel)) {
          effectiveModel = allModels.find(m => /pony|illustrious/i.test(m)) || '';
        }
        if (!effectiveModel) throw new Error('SDXL Inpaint necesita un checkpoint Pony/Illustrious instalado.');
      }
      const qwenCanvas = isCanvas && (canvasEngine === 'qwen' || isOutpaint || canvasTool === 'edit');
      if (qwenCanvas && !hasCanvasMask) {
        effectiveModel = 'qwen_image_2.1_nvfp4.safetensors';
      }
      const effectiveMode = isCanvas
        ? (isOutpaint ? 'qwen_outpaint'
          : hasCanvasMask ? (qwenCanvas ? 'qwen_inpaint' : 'regional')
          : canvasBase ? 'i2i' : 't2i')
        : genMode;
      let prepared = genMode === 't2i' && !importedWorkflow
        ? prepareT2ILoras(prompt, loras, availableLoras, loraPrompts) : null;
      if (prepared?.missing.length) {
        let updated = await api<{ loras?: string[] }>('/comfyui/atelier/models').catch(() => null);
        if (!updated?.loras?.length) {
          updated = await api<{ loras?: string[] }>('/comfyui/atelier/loras').catch(() => null);
        }
        if (updated?.loras?.length) {
          setAvailableLoras(updated.loras);
          prepared = prepareT2ILoras(prompt, loras, updated.loras, loraPrompts);
        }
      }
      if (prepared?.missing.length) {
        throw new Error(t('atelier.lora_import_invalid'));
      }
      const generationPrompt = prepared?.prompt ?? prompt.trim();
      const generationLoras = importedWorkflow && genMode === 't2i' ? [] : prepared?.loras ?? loras;
      if (prepared && JSON.stringify(generationLoras) !== JSON.stringify(loras)) {
        setLoras(generationLoras);
        setSelectedLoraName(generationLoras[generationLoras.length - 1]?.name || '');
      }
      if (genMode === 't2i' && generationLoras.length && effectiveModel
          && !isAnimaDiffusionModel(effectiveModel)
          && modelGroups.some(group => group.models.some(option =>
            option.value === effectiveModel && option.kind === 'Diffusion'))
          && !/qwen/i.test(effectiveModel)) {
        throw new Error(t('atelier.lora_unsupported_model'));
      }
      let sourceWidth = W;
      let sourceHeight = H;
      if (qwenCanvas && canvasBase) {
        const sourceImage = new Image();
        await new Promise<void>((resolve, reject) => {
          sourceImage.onload = () => resolve();
          sourceImage.onerror = () => reject(new Error('No se pudo leer la imagen base'));
          sourceImage.src = canvasBase!;
        });
        sourceWidth = sourceImage.naturalWidth;
        sourceHeight = sourceImage.naturalHeight;
      }
      const expandedWidth = sourceWidth + (isOutpaint ? outpaintSides.left + outpaintSides.right : 0);
      const expandedHeight = sourceHeight + (isOutpaint ? outpaintSides.top + outpaintSides.bottom : 0);
      if (expandedWidth > 3072 || expandedHeight > 3072) {
        throw new Error('La imagen ampliada excede 3072 píxeles por lado.');
      }
      const body: any = {
        mode: effectiveMode,
        client_id: clientId,
        global_prompt: generationPrompt,
        negative_prompt: importedWorkflow && genMode === 't2i'
          ? (importedWorkflow.inspection.negative ? negPrompt : undefined)
          : (negPrompt || 'low quality, blurry, bad anatomy, worst'),
        model: ['i2i', 'qwen_inpaint', 'qwen_outpaint'].includes(effectiveMode) ? undefined : (effectiveModel || undefined),
        base_image: (genMode !== 't2i' && canvasBase) ? canvasBase : undefined,
        width: qwenCanvas ? sourceWidth : W,
        height: qwenCanvas ? sourceHeight : H,
        cfg: effectiveCfg,
        steps,
        loras: generationLoras.length ? generationLoras.map(lora => ({
          name: lora.name, strength: lora.strength,
          clip_strength: lora.clipStrength ?? lora.strength,
        })) : undefined,
        // Mirror the working MODEL/CLIP -> LoRA -> prompt topology of the
        // installed Illustrious/Pony/Anima reference. The override also works
        // with a running backend that predates the Rust implementation.
        imported_workflow: importedWorkflow && effectiveMode === 't2i' ? importedWorkflow.workflow : undefined,
        backend_workflow: !importedWorkflow && effectiveMode === 't2i' && generationLoras.length && effectiveModel
          && !/qwen/i.test(effectiveModel)
          ? buildAtelierT2ILoraWorkflow({
              model: effectiveModel, prompt: generationPrompt,
              negative: negPrompt || 'low quality, blurry, bad anatomy, worst',
              width: W, height: H, cfg: effectiveCfg, steps, loras: generationLoras,
            }) : undefined,
        denoise: genMode === 't2i' || isOutpaint ? 1.0 : effectiveDenoise,
        outpaint: isOutpaint ? outpaintSides : undefined,
        zones: hasCanvasMask ? [{ name: 'zona1', prompt: '', strokes: [], strength: 1, mask, brush, blend: 'replace' }] : [],
      };
      const res: any = await api('/comfyui/atelier/generate', body, 'POST');
      if (!res.comfy_prompt_id) throw new Error(res.message || 'ComfyUI no devolvió un ID de trabajo');
      const job: AtelierJob = { pid: res.comfy_prompt_id, prompt: generationPrompt, startedAt: Date.now() };
      queuedJobs.current = [...(queuedJobs.current || []), job];
      refreshQueueState();
      setLog(`✓ Encolado ${job.pid.slice(0, 8)} · ${queuedJobs.current.length} trabajo(s) pendiente(s)`);
      pollHistory(job.pid);
    } catch (e: any) {
      const err = e as ApiError;
      if (err.code === 'backend.unreachable')
        setLog('❌ backend.unreachable: ¿Vesper crate caído? Revisa cargo watch en :7780');
      else if (err.code === 'comfy.unreachable')
        setLog('❌ ComfyUI no responde en la dirección configurada: ' + (err.detail || err.message));
      else if (err.code === 'atelier.qwen_components_missing')
        setLog(`❌ ${t('atelier.qwen_components_missing')} ${err.detail || ''}`);
      else setLog('❌ ' + (err.code ? err.code + ': ' : '') + (err.detail || err.message || 'Error desconocido'));
      if (!(queuedJobs.current?.length || 0) && submissions.current <= 1) {
        setGenState('error');
        scheduleReset(5000);
      }
    } finally {
      submissions.current = Math.max(0, submissions.current - 1);
      refreshQueueState();
    }
  };

  return (
    <Stack gap={0} w="fill" h="fill" className="vesper-atelier">
      {/* ── BARRA SUPERIOR UNIFICADA EN UNA SOLA LÍNEA (Estilo InvokeAI) ── */}
      <Row gap={1} align="center" className="vesper-atelier-topbar">
        {onMediaChange && <StudioMediaSwitch medium="image" onChange={onMediaChange} />}
        <Row gap={2} scroll align="center" className="vesper-atelier-topbar-scroll">
        {/* Modos por tipo de generación */}
        <ToggleGroup
          value={genMode}
          onValueChange={(v: string | null) => {
            if (!v) return;
            const nextMode = v as GenMode;
            setGenMode(nextMode);
            if (nextMode !== 't2i') setLoraManagerOpen(false);
            if (nextMode === 'canvas') setViewTab('canvas');
            else setViewTab('result');
          }}
        >
          <ToggleGroupItem value="t2i" icon="sparkles" title="Text to Image (Generación pura de texto a imagen)">
            T2I
          </ToggleGroupItem>
          <ToggleGroupItem value="i2i" icon="image" title="Image to Image (Transformación con denoise)">
            I2I
          </ToggleGroupItem>
          <ToggleGroupItem value="canvas" icon="brush" title="Modo Canvas / Inpainting (Edición regional con máscara)">
            Canvas
          </ToggleGroupItem>
        </ToggleGroup>
        {genMode === 't2i' && (
          <Button size="xs" variant="ghost" icon="layers"
            title="Abrir el panel general de LoRA Manager en ComfyUI"
            active={loraManagerOpen}
            onClick={() => void openLoraManager()}>
            {loraManagerOpen ? 'Volver a imágenes' : 'LoRA Manager'}
          </Button>
        )}
        {/* Separador vertical sutil */}
        <div style={{ width: 1, height: 20, background: 'var(--vesper-border)', margin: '0 4px' }} />

        {/* En modo Canvas: Conmutador de vista [Lienzo / Máscara] vs [Resultado] */}
        {genMode === 'canvas' ? (
          <ToggleGroup
            value={viewTab}
            onValueChange={(v: string | null) => v && setViewTab(v as 'canvas' | 'result')}
          >
            <ToggleGroupItem value="canvas" icon="brush" title="Lienzo y editor de máscara regional">
              Lienzo / Máscara
            </ToggleGroupItem>
            <ToggleGroupItem value="result" icon="image" title="Visualizador de imágenes generadas">
              Resultado {outs.length > 0 ? `(${idx + 1}/${outs.length})` : ''}
            </ToggleGroupItem>
          </ToggleGroup>
        ) : outs.length > 0 ? (
          <Badge variant="secondary">
            🖼️ {idx + 1} / {outs.length}
          </Badge>
        ) : null}

        {busy && (
          <Row gap={1} align="center">
            <div className="vesper-atelier-progress-container" style={{ minWidth: 120 }}>
              <div className="vesper-atelier-progress-header">
                <Spinner size={12} />
                <span>{queueCount ? `En cola: ${queueCount}` : 'Enviando…'}</span>
              </div>
              <div className="vesper-atelier-progress-track">
                <div
                  className="vesper-atelier-progress-bar"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
            </div>
          </Row>
        )}
        {genMode === 'canvas' && canvasTool === 'inpaint' && mask && <Badge variant="green">Máscara activa</Badge>}
        {genMode === 'canvas' && showCanvas && (base || cur?.url) && (
          <Button size="xs" variant="ghost" icon="play" onClick={animateInCinema}
            title="Send the current image to Cinema Image to Video">Animar en Cinema</Button>
        )}
        {genMode !== 't2i' && base && <Badge variant="outline">Base cargada</Badge>}

        <Spacer />

        {/* Acciones de la imagen activa */}
        {!loraManagerOpen && !showCanvas && cur && (
          <Row gap={1} align="center">
            <Button
              size="xs"
              variant="ghost"
              icon="copy"
              title="Copiar imagen actual como base para I2I o Inpainting"
              onClick={() => {
                setBase(cur.url);
                shareWithCinema(cur.url, false);
                if (genMode === 't2i') setGenMode('i2i');
                else if (genMode === 'canvas') setViewTab('canvas');
              }}
            >
              Usar como base
            </Button>
            <Button size="xs" variant="ghost" icon="play" onClick={animateInCinema}
              title="Send the selected image to Cinema → Image to Video">
              Animar en Cinema
            </Button>
            <Button
              size="xs"
              variant="ghost"
              icon="eye"
              onClick={() => window.open(cur.url, '_blank')}
            >
              Abrir
            </Button>
            <Button
              size="xs"
              variant="ghost"
              icon="close"
              title="Eliminar la imagen del historial y del disco de ComfyUI"
              disabled={!!deletingImage}
              onClick={removeImage}
            >
              {deletingImage === cur.url ? 'Eliminando…' : 'Quitar'}
            </Button>
          </Row>
        )}

        <Button size="xs" variant="ghost" icon="refresh"
          title={t('atelier.history_refresh')}
          onClick={() => void refreshHistory()}>
          {t('atelier.history_refresh')}
        </Button>
        </Row>
      </Row>

      {/* ── WORKSPACE PRINCIPAL: CONFIGURACIÓN A LA IZQUIERDA + ÁREA CREATIVA A LA DERECHA ── */}
      <AdaptiveWorkspace className="vesper-atelier-workspace" settingsLabel="Configuración" contentLabel="Imagen y Forjar"
        footer={<>
            <PromptComposer
              editor={<>
              <Stack grow gap={0}>
                {promptTab === 'pos' ? (
                  <Textarea
                    value={prompt}
                    onInput={(e: any) => {
                      setPrompt(e.target.value);
                      if (!busy && genState !== 'idle') setGenState('idle');
                    }}
                    rows={1}
                    autoGrow maxRows={5}
                    placeholder="1girl, redhead, pink eyes, ultra detailed, cinematic..."
                    className="vesper-atelier-prompt-input"
                    onKeyDown={(e: KeyboardEvent) => {
                      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
                      e.preventDefault();
                      if (genMode !== 'i2i' || base) void forge();
                    }}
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
                    placeholder="low quality, blurry, bad anatomy, extra limbs, watermark..."
                    className="vesper-atelier-prompt-input"
                    onKeyDown={(e: KeyboardEvent) => {
                      if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing) return;
                      e.preventDefault();
                      if (genMode !== 'i2i' || base) void forge();
                    }}
                  />
                )}
              </Stack>
              </>}
              nearSend={<PromptVoiceTranslate value={promptTab === 'pos' ? prompt : negPrompt} onChange={promptTab === 'pos' ? setPrompt : setNegPrompt} onSend={forge} />}
              tools={<>
              <ToggleGroup
                value={promptTab}
                onValueChange={(v: string | null) => v && setPromptTab(v as 'pos' | 'neg')}
              >
                <ToggleGroupItem value="pos" icon="sparkles">
                  Positivo
                </ToggleGroupItem>
                <ToggleGroupItem value="neg" icon="close" disabled={!!importedWorkflow && !importedWorkflow.inspection.negative}>
                  Negativo {negPrompt.trim() ? '•' : ''}
                </ToggleGroupItem>
              </ToggleGroup>
              {promptTab === 'pos' ? (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setPrompt('');
                    if (!busy) setGenState('idle');
                  }}
                >
                  Limpiar
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setNegPrompt('low quality, blurry, bad anatomy, worst quality');
                    if (!busy) setGenState('idle');
                  }}
                >
                  Reset estándar
                </Button>
              )}
              </>}
              onSend={forge}
              disabled={genMode === 'i2i' && !base}
              sendTitle={t('chat.send')}
            />
        </>}>
        {/* Columna Izquierda: Configuración técnica */}
        <Stack gap={0} className="vesper-forge-sidebar vesper-atelier-sidebar vesper-adaptive-sidebar vesper-edge-scroll">
          {/* 1. LoRA: selector arriba; adaptadores añadidos abajo. */}
          <Stack gap={2} className="vesper-forge-section vesper-atelier-section vesper-atelier-lora-section">
            <div class="vesper-atelier-lora-top">
              <div class="vesper-atelier-lora-icon" title="LoRA">
                <Icon name="layers" size={24} />
              </div>
              <div class="vesper-atelier-lora-picker">
                <NativeSelect value="" aria-label="Añadir LoRA"
                  onChange={(e: any) => addLora(e.currentTarget.value)}>
                  <option value="">+ Seleccionar LoRA</option>
                  {availableLoras.filter(name => !loras.some(l => l.name === name)).map(name => (
                    <option key={name} value={name}>{name.split(/[\\/]/).pop()}</option>
                  ))}
                </NativeSelect>
              </div>
            </div>
            <div class="vesper-atelier-lora-accumulated">
              {loras.length ? (
                <>
                  <Carousel className="vesper-atelier-lora-carousel">
                    <CarouselPrevious />
                    <CarouselContent>
                      {loras.map(lora => (
                        <CarouselItem key={lora.name} className="vesper-atelier-lora-item">
                          <div class={`vesper-atelier-lora-card${selectedLora?.name === lora.name ? ' is-selected' : ''}`}>
                            <button type="button" class="vesper-atelier-lora-card-select"
                              onClick={() => setSelectedLoraName(lora.name)}
                              aria-label={`Configurar LoRA ${lora.name}`}
                              aria-pressed={selectedLora?.name === lora.name}
                              title={lora.name}>
                              <span class="vesper-atelier-lora-thumb">
                                <img src={`/api/comfyui/atelier/lora-preview?name=${encodeURIComponent(lora.name)}`}
                                  alt="" loading="lazy"
                                  onError={(e: any) => { e.currentTarget.style.display = 'none'; }} />
                                <Icon name="layers" size={15} />
                              </span>
                              <span class="vesper-atelier-lora-card-name">{lora.name.split(/[\\/]/).pop()?.replace(/\.safetensors$/i, '')}</span>
                            </button>
                            <button type="button" class="vesper-atelier-lora-card-remove"
                              title={`Quitar ${lora.name}`} aria-label={`Quitar ${lora.name}`}
                              onClick={() => removeLora(lora.name)}>
                              <Icon name="close" size={13} />
                            </button>
                          </div>
                        </CarouselItem>
                      ))}
                    </CarouselContent>
                    <CarouselNext />
                  </Carousel>
                  {selectedLora && (
                    <Stack gap={2} className="vesper-atelier-lora-options">
                      {genMode === 't2i' && (
                        <Stack gap={1} className="vesper-atelier-lora-trigger">
                          <Textarea key={selectedLora.name}
                            value={loraPrompts[selectedLora.name] ?? ''}
                            onInput={(e: any) => setLoraPrompts(previous => ({
                              ...previous, [selectedLora.name]: e.currentTarget.value,
                            }))}
                            rows={2} autoGrow maxRows={4}
                            placeholder="Sin triggers en metadatos · escribe tu activador"
                            aria-label={`Custom prompt de ${selectedLora.name}`}
                          />
                        </Stack>
                      )}
                      <Row gap={1} align="center" className="vesper-atelier-lora-strength">
                        <TypographyMuted>{t('atelier.lora_model_strength')}</TypographyMuted>
                        <Slider key={selectedLora.name}
                          min={-1} max={2} step={0.05} value={[selectedLora.strength]}
                          label={`Model strength: ${selectedLora.name}`}
                          onValueChange={([v]: number[]) => updateLora(selectedLora.name, v)} />
                        <Badge variant="outline">{selectedLora.strength.toFixed(2)}</Badge>
                      </Row>
                      {genMode === 't2i' && (
                        <Row gap={1} align="center" className="vesper-atelier-lora-strength">
                          <TypographyMuted>{t('atelier.lora_clip_strength')}</TypographyMuted>
                          <Slider key={selectedLora.name + '-clip'}
                            min={-1} max={2} step={0.05}
                            value={[selectedLora.clipStrength ?? selectedLora.strength]}
                            label={`CLIP strength: ${selectedLora.name}`}
                            onValueChange={([v]: number[]) => updateLoraClip(selectedLora.name, v)} />
                          <Badge variant="outline">{(selectedLora.clipStrength ?? selectedLora.strength).toFixed(2)}</Badge>
                        </Row>
                      )}
                    </Stack>
                  )}
                </>
              ) : (
                <TypographyMuted>Sin LoRA añadidos</TypographyMuted>
              )}
            </div>
            {genMode === 'i2i' || (genMode === 'canvas' && (canvasEngine === 'qwen' || canvasTool !== 'inpaint')) ? (
              <div class="vesper-atelier-model-fixed" title="Modelo de difusión fijo para edición Qwen">
                <Icon name="layers" size={16} />
                <span>Difusión · Qwen Image 2.1 NVFP4</span>
                {genMode === 'i2i' && i2iStatus && !i2iStatus.ready && (
                  <TypographyMuted> · Componentes por verificar</TypographyMuted>
                )}
              </div>
            ) : genMode === 't2i' || modelGroups.length ? (
              <NativeSelect value={model} aria-label={t('comfyui.atelier_model')}
                onChange={(e: any) => pickModel(e.currentTarget.value)}>
                {!allModels.includes(model) && model && (
                  <option value={model}>{model.slice(model.lastIndexOf('/') + 1)} · {t('comfyui.workflows.model_missing')}</option>
                )}
                {!model && !allModels.length && <option value="">{t('comfyui.workflows.no_models')}</option>}
                {modelGroups.map(group => (
                  <optgroup key={group.name} label={group.name}>
                    {group.models.map(m => (
                      <option key={m.value} value={m.value}>
                        {m.label} {m.kind ? `· [${m.kind}]` : ''}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </NativeSelect>
            ) : (
              <TypographyMuted>{model || 'Sin checkpoints disponibles'}</TypographyMuted>
            )}
          </Stack>

          {/* 2. Imagen Base & Denoise (Adaptativo según el modo) */}
          {(genMode === 'i2i' || genMode === 'canvas') ? (
            <Stack gap={2} className="vesper-forge-section vesper-atelier-section">
              <Row gap={2} align="center">
                <span class="vesper-forge-label vesper-atelier-label">
                  {genMode === 'canvas' ? 'Lienzo / Base de Inpaint' : 'Imagen Base (I2I)'}
                </span>
                <Spacer />
                {base && (
                  <Button
                    size="xs"
                    variant="ghost"
                    icon="close"
                    onClick={() => {
                      setBase(null);
                      setMask('');
                      try {
                        localStorage.removeItem(LS_BASE);
                        localStorage.removeItem(LS_MASK);
                      } catch {}
                    }}
                  >
                    Quitar
                  </Button>
                )}
              </Row>

              {!base ? (
                <Row
                  as="label"
                  gap={2}
                  align="center"
                  w="fill"
                  className="vesper-forge-drop vesper-atelier-drop"
                  style={{ cursor: 'pointer' }}
                >
                  <input
                    type="file"
                    hidden
                    accept="image/*"
                    onChange={(e) => {
                      const f = (e.target as HTMLInputElement).files?.[0];
                      if (!f) return;
                      const r = new FileReader();
                      r.onload = () => {
                        setBase(r.result as string);
                        setViewTab('canvas');
                      };
                      r.readAsDataURL(f);
                    }}
                  />
                  <ForgeReferenceEmpty />
                </Row>
              ) : (
                <Stack gap={2}>
                  <ForgeReferenceRow
                    preview={<SimpleImage src={base} alt="base" size={44} radius="md" expandable={true} />}
                    label="Imagen cargada">
                    <Row gap={1}>
                      {!qwenImageEdit && (
                        <Button size="xs" variant="ghost" onClick={() => setBaseOp(0)}>
                          Transparente
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => setBaseOp(1)}>
                        100%
                      </Button>
                    </Row>
                  </ForgeReferenceRow>
                  <Row gap={2} align="center">
                    <span style={{ minWidth: 64, fontSize: 11 }}>Opacidad</span>
                    <Slider
                      min={0}
                      max={1}
                      step={0.05}
                      value={[effectiveBaseOp]}
                      disabled={qwenImageEdit}
                      label="Opacidad de la imagen base"
                      onValueChange={([v]: number[]) => setBaseOp(v)}
                    />
                    <Badge variant="outline">{Math.round(effectiveBaseOp * 100)}%</Badge>
                  </Row>
                </Stack>
              )}

              {/* Slider de Denoise para I2I y Canvas */}
              <Row gap={2} align="center">
                <span style={{ minWidth: 64, fontSize: 11 }}>Denoise</span>
                <Slider
                  min={0.1}
                  max={1.0}
                  step={0.02}
                  value={[effectiveDenoise]}
                  disabled={qwenImageEdit}
                  label="Denoise"
                  onValueChange={([v]: number[]) => setDenoise(v)}
                />
                <Badge variant="outline">{Math.round(effectiveDenoise * 100)}%</Badge>
              </Row>
              {qwenImageEdit && (
                <TypographyMuted style={{ fontSize: 11 }}>
                  Qwen Image 2.1: opacidad y denoise fijados al 100%.
                </TypographyMuted>
              )}
            </Stack>
          ) : null}

          {genMode === 'canvas' && (
            <Stack gap={2} className="vesper-forge-section vesper-atelier-section">
              <span class="vesper-forge-label vesper-atelier-label">Herramientas de lienzo</span>
              <ToggleGroup value={canvasTool} onValueChange={(v: string | null) => v && setCanvasTool(v as CanvasTool)}>
                <ToggleGroupItem value="edit" icon="image" title="Edit the complete reference image with Qwen">Editar</ToggleGroupItem>
                <ToggleGroupItem value="inpaint" icon="brush" title="Change only the painted region">Inpaint</ToggleGroupItem>
                <ToggleGroupItem value="outpaint" icon="maximize" title="Extend the image beyond its edges">Outpaint</ToggleGroupItem>
              </ToggleGroup>
              {canvasTool === 'inpaint' && (
                <ToggleGroup value={canvasEngine} onValueChange={(v: string | null) => v && setCanvasEngine(v as CanvasEngine)}>
                  <ToggleGroupItem value="qwen">Qwen Image Edit 2.1</ToggleGroupItem>
                  <ToggleGroupItem value="sdxl">SDXL / Pony</ToggleGroupItem>
                </ToggleGroup>
              )}
              {canvasTool === 'outpaint' && (
                <Stack gap={2}>
                  <TypographyMuted style={{ fontSize: 11 }}>
                    Qwen amplía los bordes y conserva el centro. Describe qué aparecerá fuera de la imagen.
                  </TypographyMuted>
                  {([
                    ['left', 'Izquierda'], ['right', 'Derecha'],
                    ['top', 'Arriba'], ['bottom', 'Abajo'],
                  ] as const).map(([side, label]) => (
                    <Row gap={2} align="center" key={side}>
                      <span style={{ minWidth: 65, fontSize: 11 }}>{label}</span>
                      <Slider min={0} max={512} step={32}
                        value={[outpaintSides[side]]}
                        onValueChange={([value]: number[]) => setOutpaintSides(previous => ({
                          ...previous, [side]: value,
                        }))} />
                      <Badge variant="outline">{outpaintSides[side]} px</Badge>
                    </Row>
                  ))}
                  <Row gap={2} align="center">
                    <span style={{ minWidth: 65, fontSize: 11 }}>Suavizado</span>
                    <Slider min={0} max={96} step={8} value={[outpaintSides.feather]}
                      onValueChange={([value]: number[]) => setOutpaintSides(previous => ({
                        ...previous, feather: value,
                      }))} />
                    <Badge variant="outline">{outpaintSides.feather} px</Badge>
                  </Row>
                  {!(base || cur?.url) && (
                    <TypographyMuted style={{ fontSize: 11 }}>Carga una imagen para expandirla.</TypographyMuted>
                  )}
                </Stack>
              )}
              {canvasTool === 'edit' && (
                <TypographyMuted style={{ fontSize: 11 }}>
                  Qwen edita toda la imagen con el prompt; los trazos se conservan para Inpaint.
                </TypographyMuted>
              )}
            </Stack>
          )}

          {/* 3. Pincel de Máscara (Exclusivo de modo Canvas / Inpaint) */}
          {genMode === 'canvas' && canvasTool === 'inpaint' && (
            <Stack gap={2} className="vesper-forge-section vesper-atelier-section">
              <Row gap={2} align="center">
                <span class="vesper-forge-label vesper-atelier-label">Pincel de Máscara</span>
                <Spacer />
                {mask && (
                  <Button
                    size="xs"
                    variant="ghost"
                    icon="close"
                    onClick={() => {
                      setMask('');
                      try { localStorage.removeItem(LS_MASK); } catch {}
                    }}
                  >
                    Limpiar
                  </Button>
                )}
              </Row>
              <Row gap={2} align="center">
                <span style={{ minWidth: 40, fontSize: 11 }}>Grosor</span>
                <Slider
                  min={5}
                  max={120}
                  step={1}
                  value={[brush]}
                  onValueChange={([v]: number[]) => setBrush(v)}
                />
                <Badge variant="outline">{brush}px</Badge>
              </Row>
              <Row gap={2} align="center">
                <span style={{ minWidth: 40, fontSize: 11 }}>Tinta</span>
                <Slider
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={[maskOp]}
                  onValueChange={([v]: number[]) => setMaskOp(v)}
                />
                <Badge variant="outline">{Math.round(maskOp * 100)}%</Badge>
              </Row>
            </Stack>
          )}

          {/* Diseño de dimensiones compartido: cada módulo conserva sus presets. */}
          <ForgeDimensions
            presets={DIMENSION_PRESETS} aspect={selectedAspect} width={W} height={H}
            onAspectChange={setSelectedAspect} onDimensionChange={selectDimension}
            onWidthChange={setW} onHeightChange={setH}
          />

          {/* Controles numéricos compartidos; parámetros exclusivos de imágenes. */}
          <Stack gap={2} className="vesper-forge-section vesper-atelier-section">
            <span class="vesper-forge-label vesper-atelier-label">Sampling</span>
            <ForgeSliderRow label="CFG" value={effectiveCfg} axisWidth={28}
              min={genMode === 'i2i' ? 0 : 1} max={genMode === 'i2i' ? 3 : 15}
              step={0.5} onChange={v => genMode === 'i2i' ? setQwenCfg(v) : setCfg(v)} />
            <ForgeSliderRow label="Steps" value={steps} axisWidth={28}
              min={10} max={60} step={1} onChange={setSteps} />
          </Stack>

          {/* 6. Compact workflow import; keep generation diagnostics. */}
          <Stack gap={2} className="vesper-forge-section vesper-atelier-section">
            <span class="vesper-forge-label vesper-atelier-label">Workflow</span>
            <WorkflowImport selected={importedWorkflow} hasVesperLoras={loras.length > 0} onImported={(selection) => {
              importedWorkflowRef.current = selection;
              setImportedWorkflow(selection);
              if (!selection) {
                setModel(current => allModels.includes(current) ? current : allModels[0] || '');
                return;
              }
              const fields = selection.inspection;
              if (fields.positive) setPrompt(fields.positive.value);
              // Absence of a negative input must not revive the user's previous negative prompt.
              setNegPrompt(fields.negative?.value ?? '');
              setModel(fields.model?.value ?? '');
              setGenMode('t2i');
              setPromptTab('pos');
            }} />
            {log && (
              <Alert tone={busy ? 'info' : log.startsWith('❌') ? 'err' : 'ok'}>
                {log.slice(0, 400)}
              </Alert>
            )}
          </Stack>
        </Stack>

        {/* Columna Derecha: IMAGEN ACA + PROMPT ACA */}
        <Stack gap={2} grow className="vesper-atelier-main vesper-adaptive-content">
          {loraManagerOpen ? (
            <Stack gap={0} grow className="vesper-atelier-lora-manager-view">
              {loraManagerError ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia icon="warning" />
                    <EmptyTitle>{t('atelier.lora_manager_unavailable')}</EmptyTitle>
                  </EmptyHeader>
                  <TypographyMuted>{loraManagerError}</TypographyMuted>
                  <Button size="xs" variant="ghost" onClick={() => void openLoraManager(true)}>{t('comfyui.retry')}</Button>
                </Empty>
              ) : loraManagerUrl ? (
                <iframe ref={loraManagerFrame} title="LoRA Manager de ComfyUI" className="vesper-atelier-lora-manager-frame"
                  src={loraManagerUrl} />
              ) : (
                <Row align="center" justify="center" gap={2} className="vesper-atelier-lora-manager-loading">
                  <Spinner size={16} />
                  <TypographyMuted>{t('atelier.lora_manager_loading')}</TypographyMuted>
                </Row>
              )}
            </Stack>
          ) : (
          <>
          {/* Bloque Superior: IMAGEN ACA (Escenario principal con máximo espacio vertical) */}
          <Stack gap={0} grow className="vesper-atelier-stage">
            <div className="vesper-atelier-viewport">
              {showCanvas ? (
                <CanvasInk
                  base={base}
                  baseOp={effectiveBaseOp}
                  maskOp={maskOp}
                  brush={brush}
                  enabled={canvasTool === 'inpaint'}
                  W={W}
                  H={H}
                  onMask={setMask}
                />
              ) : cur ? (
                <div className="vesper-atelier-result-container vesper-atelier-results">
                  <div
                    className="vesper-atelier-result-card"
                    style={{
                      '--atelier-aspect': curDim ? `${curDim.w}/${curDim.h}` : `${W}/${H}`,
                    } as any}
                  >
                    <img
                      src={cur.url}
                      alt={cur.prompt || 'Atelier render'}
                      className="vesper-atelier-result-image"
                      onLoad={(e: any) => {
                        const el = e.currentTarget;
                        if (el?.naturalWidth && el?.naturalHeight) {
                          setCurDim({ w: el.naturalWidth, h: el.naturalHeight });
                        }
                      }}
                      onClick={() => setLightboxOpen(true)}
                      title="Clic para ampliar y hacer zoom"
                    />

                    {/* Barra flotante de herramientas rápidas */}
                    <div className="vesper-atelier-result-toolbar">
                      <Button
                        size="xs"
                        variant="secondary"
                        icon="zoomIn"
                        onClick={(e: any) => {
                          e.stopPropagation();
                          setLightboxOpen(true);
                        }}
                        title="Pantalla completa (Zoom y paneo)"
                      >
                        Ampliar
                      </Button>
                      <Button
                        size="xs"
                        variant="secondary"
                        icon="download"
                        onClick={downloadCurrent}
                        title="Descargar imagen"
                      />
                      <Button
                        size="xs"
                        variant="secondary"
                        icon={copiedPrompt ? 'check' : 'copy'}
                        onClick={copyPrompt}
                        title={copiedPrompt ? '¡Prompt copiado!' : 'Copiar prompt al portapapeles'}
                      />
                      <Button
                        size="xs"
                        variant="secondary"
                        icon="spark"
                        onClick={useAsBase}
                        title="Usar como base para I2I o Lienzo"
                      >
                        Usar como base
                      </Button>
                    </div>

                    {/* Badge informativo flotante con resolución */}
                    <div className="vesper-atelier-result-badge">
                      <span>{curDim ? `${curDim.w}×${curDim.h}` : `${W}×${H}`}</span>
                      {outs.length > 1 && (
                        <span className="vesper-atelier-result-counter">
                          {idx + 1} / {outs.length}
                        </span>
                      )}
                    </div>

                    {/* Flechas de navegación rápida entre resultados */}
                    {outs.length > 1 && (
                      <>
                        <button
                          type="button"
                          className="vesper-atelier-nav-arrow is-prev"
                          onClick={(e) => {
                            e.stopPropagation();
                            setIdx((prev) => (prev > 0 ? prev - 1 : outs.length - 1));
                          }}
                          title="Imagen anterior"
                        >
                          ‹
                        </button>
                        <button
                          type="button"
                          className="vesper-atelier-nav-arrow is-next"
                          onClick={(e) => {
                            e.stopPropagation();
                            setIdx((prev) => (prev < outs.length - 1 ? prev + 1 : 0));
                          }}
                          title="Imagen siguiente"
                        >
                          ›
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia icon="image" />
                    <EmptyTitle>Sin resultados aún</EmptyTitle>
                  </EmptyHeader>
                  <TypographyMuted>
                    {genMode === 't2i'
                      ? 'Escribe tu prompt abajo y pulsa Forjar ✨ para ver aquí la imagen en alta definición.'
                      : genMode === 'i2i'
                      ? 'Carga una imagen base a la izquierda y pulsa Forjar ✨. Qwen 2.1 usa opacidad y denoise al 100%.'
                      : 'Pinta una máscara en el lienzo o pulsa Forjar ✨ para generar con ComfyUI.'}
                  </TypographyMuted>
                </Empty>
              )}
            </div>

            {/* Show only images from the currently connected ComfyUI, not a prior browser session. */}
            {outs.length === 0 && (
              <Row gap={2} align="center" className="vesper-atelier-stage-footer">
                <TypographyMuted style={{ fontSize: 11 }}>
                  {t('atelier.history_' + (historyState === 'ready' ? 'empty' : historyState))}
                </TypographyMuted>
              </Row>
            )}
            {/* Tira horizontal de historial (Filmstrip) */}
            {outs.length > 0 && (
              <Row gap={2} align="center" className="vesper-atelier-stage-footer">
                <TypographyMuted style={{ fontSize: 11, minWidth: 60 }}>
                  Historial ({outs.length}):
                </TypographyMuted>
                <ImageHistoryStrip
                  images={outs}
                  idx={idx}
                  onSelect={(i: number) => {
                    setIdx(i);
                    setViewTab('result');
                  }}
                />
              </Row>
            )}
          </Stack>
          </>
          )}
        </Stack>
      </AdaptiveWorkspace>
      {lightboxOpen && cur && (
        <Lightbox
          src={cur.url}
          alt={cur.prompt || 'Atelier render'}
          gallery={outs.map(image => ({ src: image.url, alt: image.prompt || 'Atelier render', kind: 'image' as const }))}
          galleryIndex={Math.min(idx, Math.max(0, outs.length - 1))}
          onGalleryIndexChange={setIdx}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </Stack>
  );
}
