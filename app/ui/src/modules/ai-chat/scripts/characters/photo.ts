// Photo mode: the visual novel's moment as a picture to keep or share — the
// scene, the cast standing (the speaker in front), the line in its box with
// the speaker's name, a thin frame. Drawn on a canvas from the person's own
// files (same origin, so the canvas can be saved).

export interface Shot {
  background?: string;
  sprites: { src: string; speaking: boolean }[];
  name: string;
  line: string;
  accent?: string;
}

const W = 1280, H = 720;

const load = (src: string) => new Promise<HTMLImageElement | null>(ok => {
  const img = new Image();
  img.onload = () => ok(img);
  img.onerror = () => ok(null);
  img.src = src;
});

/** Words into lines no wider than `width`, at most `max` lines (the last one cut with …). */
export function wrap(measure: (text: string) => number, text: string, width: number, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.replace(/\s+/g, ' ').trim().split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (measure(next) <= width || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  if (lines.length <= max) return lines;
  const kept = lines.slice(0, max);
  kept[max - 1] = `${kept[max - 1].replace(/\s+\S*$/, '')}…`;
  return kept;
}

export async function photo(shot: Shot): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  const accent = shot.accent || '#7dd3fc';

  const bg = shot.background ? await load(shot.background) : null;
  if (bg) {
    const scale = Math.max(W / bg.width, H / bg.height);
    g.drawImage(bg, (W - bg.width * scale) / 2, (H - bg.height * scale) / 2, bg.width * scale, bg.height * scale);
  } else {
    const sky = g.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#0b1020');
    sky.addColorStop(1, '#1e293b');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
  }

  // The cast, the speaker drawn last (in front) and brighter.
  const people = (await Promise.all(shot.sprites.map(async s => ({ ...s, img: await load(s.src) })))).filter(p => p.img);
  const slot = W / (people.length + 1);
  const order = people.map((p, i) => ({ ...p, x: slot * (i + 1) })).sort((a, b) => Number(a.speaking) - Number(b.speaking));
  for (const p of order) {
    const img = p.img!;
    const h = H * 0.9;
    const w = (img.width / img.height) * h;
    g.filter = p.speaking || people.length === 1 ? 'none' : 'brightness(0.55)';
    g.drawImage(img, p.x - w / 2, H - h, w, h);
  }
  g.filter = 'none';

  // The line's box.
  const box = { x: 40, y: H - 210, w: W - 80, h: 170 };
  g.fillStyle = 'rgba(8, 12, 24, 0.82)';
  g.strokeStyle = accent;
  g.lineWidth = 2;
  g.beginPath();
  g.roundRect(box.x, box.y, box.w, box.h, 16);
  g.fill();
  g.stroke();
  if (shot.name) {
    g.font = '600 26px system-ui, sans-serif';
    const tag = g.measureText(shot.name).width + 36;
    g.fillStyle = accent;
    g.beginPath();
    g.roundRect(box.x + 24, box.y - 22, tag, 44, 10);
    g.fill();
    g.fillStyle = '#0b1020';
    g.fillText(shot.name, box.x + 42, box.y + 9);
  }
  g.font = '24px system-ui, sans-serif';
  g.fillStyle = '#f1f5f9';
  wrap(t => g.measureText(t).width, shot.line.replace(/[*_]/g, ''), box.w - 60, 4).forEach((l, i) => g.fillText(l, box.x + 30, box.y + 58 + i * 32));

  // A thin frame and the mark.
  g.strokeStyle = accent;
  g.lineWidth = 6;
  g.strokeRect(3, 3, W - 6, H - 6);
  g.font = '600 16px system-ui, sans-serif';
  g.fillStyle = 'rgba(255,255,255,0.7)';
  g.fillText('vesper', W - 90, 30);

  return new Promise((ok, fail) => canvas.toBlob(b => (b ? ok(b) : fail(new Error('photo.failed'))), 'image/png'));
}
