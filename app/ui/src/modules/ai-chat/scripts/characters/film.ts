// An album's day as a film: its pictures one after another (a slow zoom, a
// crossfade, the day as a title), the pad of each one's feeling under it (the
// visual novel's music), drawn on a canvas the person watches and recorded by
// the browser (MediaRecorder): a WebM to keep. Nothing leaves the machine.
import { padInto } from './ambience.ts';
import { musicOf } from './sprites.ts';

export const SECONDS = 4;
const FADE = 0.9;

/** At `t` seconds: the picture shown (`i`), how far into it (`local`), how much of the next fades in (`mix`). */
export function frameAt(t: number, n: number, each = SECONDS, fade = FADE): { i: number; local: number; mix: number } {
  const i = Math.max(0, Math.min(n - 1, Math.floor(t / each)));
  const local = t - i * each;
  return { i, local, mix: i < n - 1 ? Math.max(0, Math.min(1, (local - (each - fade)) / fade)) : 0 };
}

const load = (url: string) => new Promise<HTMLImageElement>((res, rej) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = () => rej(new Error('film.no_picture'));
  img.src = url;
});

/** A picture over the whole frame (cover), zoomed a little more as its time goes. */
function paint(g: CanvasRenderingContext2D, img: HTMLImageElement, local: number, alpha: number) {
  const { width: w, height: h } = g.canvas;
  const zoom = 1 + 0.08 * (local / SECONDS);
  const scale = Math.max(w / img.width, h / img.height) * zoom;
  g.globalAlpha = alpha;
  g.drawImage(img, (w - img.width * scale) / 2, (h - img.height * scale) / 2, img.width * scale, img.height * scale);
  g.globalAlpha = 1;
}

const kind = () => ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t)) ?? 'video/webm';

/** The film, played on `canvas` while it is recorded; resolves with the WebM. */
export async function film(canvas: HTMLCanvasElement, pictures: { url: string; mood?: string | null }[], title: string, onTime?: (t: number, total: number) => void): Promise<Blob> {
  const images = await Promise.all(pictures.map(p => load(p.url)));
  if (!images.length) throw new Error('film.empty');
  const g = canvas.getContext('2d')!;
  const sound = new AudioContext();
  const into = sound.createMediaStreamDestination();
  const stream = canvas.captureStream(30);
  into.stream.getAudioTracks().forEach(track => stream.addTrack(track));
  const recorder = new MediaRecorder(stream, { mimeType: kind() });
  const chunks: Blob[] = [];
  recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise<Blob>(res => { recorder.onstop = () => res(new Blob(chunks, { type: 'video/webm' })); });
  const total = images.length * SECONDS;
  let mood = '', stop: (() => void) | null = null;
  recorder.start(500);
  const start = performance.now();
  await new Promise<void>(res => {
    const tick = () => {
      const t = (performance.now() - start) / 1000;
      if (t >= total) { res(); return; }
      const { i, local, mix } = frameAt(t, images.length);
      const now = musicOf(pictures[i].mood ?? 'neutral');
      if (now !== mood) { stop?.(); mood = now; stop = padInto(sound, into, mood, 0.05); }
      g.fillStyle = '#000';
      g.fillRect(0, 0, canvas.width, canvas.height);
      paint(g, images[i], local, 1);
      if (mix > 0) paint(g, images[i + 1], 0, mix);
      // The day as a title, its first two seconds.
      if (t < 2.2) {
        g.globalAlpha = Math.min(1, (2.2 - t) / 0.6);
        g.fillStyle = 'rgba(0,0,0,0.45)';
        g.fillRect(0, canvas.height - 96, canvas.width, 96);
        g.fillStyle = '#fff';
        g.font = '600 34px system-ui, sans-serif';
        g.fillText(title, 40, canvas.height - 38);
        g.globalAlpha = 1;
      }
      onTime?.(t, total);
      requestAnimationFrame(tick);
    };
    tick();
  });
  stop?.();
  await new Promise(r => setTimeout(r, 300));
  recorder.stop();
  const blob = await done;
  sound.close().catch(() => {});
  return blob;
}
