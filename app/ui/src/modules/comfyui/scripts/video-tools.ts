/** Local video editing primitives used by Cinema. No network calls or GPU jobs.
 * All inputs are same-origin ComfyUI view URLs, local files, or data URLs. */
export type VideoCrop = 'original' | '16:9' | '9:16' | '1:1' | '4:5';

export function videoCropRect(w: number, h: number, aspect: VideoCrop) {
  if (!(w > 0 && h > 0)) throw new Error('El vídeo no tiene dimensiones válidas.');
  const ratio = aspect === 'original' ? w / h : ({ '16:9': 16 / 9, '9:16': 9 / 16, '1:1': 1, '4:5': 4 / 5 })[aspect];
  const cropW = Math.min(w, h * ratio);
  const cropH = Math.min(h, w / ratio);
  return { x: Math.round((w - cropW) / 2), y: Math.round((h - cropH) / 2),
    width: Math.round(cropW), height: Math.round(cropH) };
}

export function storyboardTimes(start: number, end: number, duration: number, count: number) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Carga el vídeo antes de crear el storyboard.');
  if (![3, 4, 6, 9].includes(count)) throw new Error('Cantidad de fotogramas no válida.');
  const from = Math.max(0, Math.min(duration - .05, start));
  const to = Math.min(duration - .02, Math.max(from, end));
  return Array.from({ length: count }, (_, index) => from + (to - from) * index / Math.max(1, count - 1));
}

export function clampVideoRange(start: number, end: number, duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Espera a que se cargue el vídeo.');
  const from = Math.max(0, Math.min(duration - 0.1, Number.isFinite(start) ? start : 0));
  const to = Math.min(duration, Number.isFinite(end) ? end : duration);
  if (to - from < 0.25) throw new Error('El recorte debe durar al menos 0,25 segundos.');
  if (to - from > 30) throw new Error('Selecciona un máximo de 30 segundos por recorte.');
  return { from, to };
}
const listen = (video: HTMLVideoElement, event: string, timeout: number): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => { clean(); reject(new Error('Tiempo de carga del vídeo agotado.')); }, timeout);
    const clean = () => { clearTimeout(timer); video.removeEventListener(event, done); video.removeEventListener('error', fail); };
    const done = () => { clean(); resolve(); };
    const fail = () => { clean(); reject(new Error('No se pudo leer el archivo de vídeo.')); };
    video.addEventListener(event, done, { once: true });
    video.addEventListener('error', fail, { once: true });
  });

async function seek(video: HTMLVideoElement, seconds: number) {
  if (!Number.isFinite(video.duration) || video.duration <= 0) throw new Error('Vídeo sin duración válida.');
  const value = Math.max(0, Math.min(video.duration - 0.02, seconds));
  if (Math.abs(video.currentTime - value) <= 0.015) {
    if (video.readyState < 2) await listen(video, 'loadeddata', 15000);
    return;
  }
  const event = listen(video, 'seeked', 15000);
  video.currentTime = value;
  await event;
  if (video.readyState < 2) await listen(video, 'loadeddata', 15000);
}

function frameCanvas(video: HTMLVideoElement, aspect: VideoCrop, maxEdge = 1920) {
  const crop = videoCropRect(video.videoWidth, video.videoHeight, aspect);
  const scale = Math.min(1, maxEdge / Math.max(crop.width, crop.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(crop.width * scale / 2) * 2);
  canvas.height = Math.max(2, Math.round(crop.height * scale / 2) * 2);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D no disponible en este navegador.');
  return { canvas, ctx, crop };
}
function draw(video: HTMLVideoElement, target: ReturnType<typeof frameCanvas>) {
  target.ctx.drawImage(video, target.crop.x, target.crop.y, target.crop.width, target.crop.height,
    0, 0, target.canvas.width, target.canvas.height);
}

/** Capture the chosen frame from a playable video as a PNG. */
export async function captureVideoFrame(video: HTMLVideoElement, seconds: number, aspect: VideoCrop): Promise<string> {
  video.pause();
  await seek(video, seconds);
  const target = frameCanvas(video, aspect);
  try { draw(video, target); return target.canvas.toDataURL('image/png'); }
  catch { throw new Error('No se pudo capturar el fotograma. Comprueba el origen del vídeo.'); }
}

const blobToDataURL = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('No se pudo convertir el clip en referencia.'));
  reader.onload = () => resolve(String(reader.result));
  reader.readAsDataURL(blob);
});
export { blobToDataURL };

/** Build a real contact sheet from evenly spaced frames without disturbing the visible player. */
export async function captureVideoStoryboard(sourceUrl: string, start: number, end: number,
  aspect: VideoCrop, count: number): Promise<string> {
  const source = document.createElement('video');
  source.preload = 'auto';
  source.playsInline = true;
  source.muted = true;
  // Some Chromium versions delay decoding detached videos on background tabs.
  source.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:2px;height:2px;pointer-events:none';
  document.body.appendChild(source);
  source.src = sourceUrl;
  try {
    if (source.readyState < 1) await listen(source, 'loadedmetadata', 18000);
    const times = storyboardTimes(start, end, source.duration, count);
    const crop = videoCropRect(source.videoWidth, source.videoHeight, aspect);
    const scale = Math.min(1, 480 / Math.max(crop.width, crop.height));
    const tileW = Math.max(2, Math.round(crop.width * scale / 2) * 2);
    const tileH = Math.max(2, Math.round(crop.height * scale / 2) * 2);
    const columns = count === 3 ? 3 : count === 9 ? 3 : 2;
    const rows = Math.ceil(count / columns);
    const canvas = document.createElement('canvas');
    canvas.width = columns * tileW;
    canvas.height = rows * (tileH + 26);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas no disponible.');
    ctx.fillStyle = '#111';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let i = 0; i < times.length; i++) {
      await seek(source, times[i]);
      ctx.drawImage(source, crop.x, crop.y, crop.width, crop.height,
        (i % columns) * tileW, Math.floor(i / columns) * (tileH + 26), tileW, tileH);
      ctx.fillStyle = '#fff';
      ctx.font = '15px monospace';
      ctx.fillText(times[i].toFixed(2) + 's', (i % columns) * tileW + 8,
        Math.floor(i / columns) * (tileH + 26) + tileH + 18);
    }
    return canvas.toDataURL('image/png');
  } finally {
    source.pause(); source.removeAttribute('src'); source.load(); source.remove();
  }
}

/** Export a cropped/time-trimmed WebM clip via native MediaRecorder.
 * Uses a private playback element, so the visible player is not interrupted.
 * Browser media capture may not retain the source audio. */
export async function recordVideoClip(sourceUrl: string, start: number, end: number,
  aspect: VideoCrop, onProgress?: (value: number) => void): Promise<Blob> {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') {
    throw new Error('El navegador no admite exportación de clips con MediaRecorder.');
  }
  if (document.visibilityState === 'hidden') {
    throw new Error('Mantén la pestaña Cinema visible mientras exportas el clip.');
  }
  const video = document.createElement('video');
  video.preload = 'auto';
  video.playsInline = true;
  video.muted = true;
  // Some Chromium versions suspend decoding for detached muted videos.
  video.style.cssText = 'position:fixed;left:-10000px;top:-10000px;width:2px;height:2px;pointer-events:none';
  document.body.appendChild(video);
  video.src = sourceUrl;
  let stream: MediaStream | null = null;
  try {
    if (video.readyState < 1) await listen(video, 'loadedmetadata', 18000);
    const { from, to } = clampVideoRange(start, end, video.duration);
    await seek(video, from);
    const target = frameCanvas(video, aspect, 1280);
    draw(video, target);
    stream = target.canvas.captureStream(24);
    try {
      const videoCapture = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
      if (videoCapture) for (const track of videoCapture.getAudioTracks()) stream.addTrack(track);
    } catch { /* Audio capture is browser-dependent; export the picture track. */ }
    const mimeType = ['video/webm;codecs=vp9,opus','video/webm;codecs=vp8,opus','video/webm;codecs=vp8','video/webm']
      .find(m => MediaRecorder.isTypeSupported(m));
    if (!mimeType) throw new Error('Este navegador no permite exportar vídeo WebM.');
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 3_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const result = new Promise<Blob>((resolve, reject) => {
      recorder.onerror = () => reject(new Error('Falló la grabación del clip.'));
      recorder.onstop = () => chunks.length
        ? resolve(new Blob(chunks, { type: mimeType.split(';')[0] }))
        : reject(new Error('La exportación produjo un clip vacío.'));
    });
    // If visibility cancels the export, stop() may reject before result is awaited.
    void result.catch(() => {});
    recorder.start(500);
    try {
      await video.play();
      await new Promise<void>((resolve, reject) => {
        let lastProgress = -1;
        let finished = false;
        const deadline = Date.now() + (to - from) * 1000 + 8000;
        let timer: ReturnType<typeof setInterval>;
        const finish = (error?: unknown) => {
          if (finished) return;
          finished = true;
          clearInterval(timer);
          document.removeEventListener('visibilitychange', onVisibilityChange);
          if (error) reject(error); else resolve();
        };
        const onVisibilityChange = () => {
          if (document.visibilityState === 'hidden') finish(new Error('Mantén la pestaña Cinema visible mientras exportas el clip.'));
        };
        const step = () => {
          try {
            if (document.visibilityState === 'hidden') return onVisibilityChange();
            if (video.error) throw new Error('No se pudo reproducir el vídeo para recortarlo.');
            draw(video, target);
            const current = Math.min(to, video.currentTime);
            const progress = Math.min(100, Math.round((current - from) / (to - from) * 100));
            if (progress !== lastProgress) { onProgress?.(progress); lastProgress = progress; }
            if (current >= to - 0.035 || video.ended) finish();
            else if (Date.now() > deadline) finish(new Error('El recorte excedió el tiempo de espera. Intenta otro formato.'));
          } catch (error) { finish(error); }
        };
        timer = setInterval(step, 45);
        document.addEventListener('visibilitychange', onVisibilityChange);
        step();
      });
    } finally {
      video.pause();
      if (recorder.state !== 'inactive') recorder.stop();
    }
    return await Promise.race([
      result,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('La codificación WebM no finalizó.')), 6000)),
    ]);
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    stream?.getTracks().forEach(t => t.stop());
  }
}
