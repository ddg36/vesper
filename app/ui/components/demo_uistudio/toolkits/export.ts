// Getting a drawing out: a download, a data URL, an SVG as a PNG, and the colors a board shows.
export function download(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

export const dataUrl = (blob: Blob) => new Promise<string>(done => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsDataURL(blob); });

/** An SVG (toSvg) as a PNG, `scale` pixels per unit. */
export function toPng(svg: string, scale = 1): Promise<Blob> {
  return new Promise((done, fail) => {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); fail(new Error('svg')); };
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const g = c.getContext('2d')!;
      g.scale(scale, scale);
      g.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);
      c.toBlob(b => (b ? done(b) : fail(new Error('png'))), 'image/png');
    };
    img.src = url;
  });
}

/** A dot grid's rows (crop) as a PNG, black ink on white like the sketch's copy: one monospace cell per
 *  character, at the grid's own size and line height so box lines meet across rows; `scale` pixels per unit. */
export function gridPng(rows: string[], scale = 2): Promise<Blob> {
  const font = `14px ${getComputedStyle(document.documentElement).getPropertyValue('--vesper-font-mono').trim() || 'ui-monospace, monospace'}`;
  const height = 14 * 1.15;
  const probe = document.createElement('canvas').getContext('2d')!;
  probe.font = font;
  const width = probe.measureText('.'.repeat(20)).width / 20;
  const c = document.createElement('canvas');
  c.width = Math.ceil(Math.max(...rows.map(r => Array.from(r).length)) * width * scale);
  c.height = Math.ceil(rows.length * height * scale);
  const g = c.getContext('2d')!;
  g.scale(scale, scale);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#000000';
  g.font = font;
  g.textBaseline = 'middle';
  // The blocks are drawn as rectangles, not glyphs: a font's antialiasing leaves hairlines between neighbours.
  const SHADE: Record<string, number> = { '█': 1, '▓': 0.75, '▒': 0.5, '░': 0.25 };
  rows.forEach((row, r) => Array.from(row).forEach((ch, i) => {
    if (ch === ' ') return;
    const shade = SHADE[ch];
    if (!shade) return g.fillText(ch, i * width, (r + 0.5) * height);
    g.globalAlpha = shade;
    g.fillRect(i * width, r * height, width + (shade === 1 ? 0.5 : 0), height + (shade === 1 ? 0.5 : 0));
    g.globalAlpha = 1;
  }));
  return new Promise((done, fail) => c.toBlob(b => (b ? done(b) : fail(new Error('png'))), 'image/png'));
}

/** A picture sampled into rows × columns of luminance (0 black … 255 white): fitted inside the grid and centered on
 *  white, each cell twice as tall as wide, like a monospace character. */
export async function luminance(blob: Blob, rows: number, cols: number): Promise<number[][]> {
  const bitmap = await createImageBitmap(blob), cw = 4, ch = 8;
  const c = document.createElement('canvas');
  c.width = cols * cw;
  c.height = rows * ch;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, c.width, c.height);
  const k = Math.min(c.width / bitmap.width, c.height / bitmap.height);
  g.drawImage(bitmap, (c.width - bitmap.width * k) / 2, (c.height - bitmap.height * k) / 2, bitmap.width * k, bitmap.height * k);
  const px = g.getImageData(0, 0, c.width, c.height).data;
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, col) => {
    let sum = 0;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const i = ((r * ch + y) * c.width + col * cw + x) * 4; sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; }
    return sum / (cw * ch);
  }));
}

/** A board's colors as it shows them: the paper and the ink (currentColor). */
export const boardColors = (board: Element) => ({
  paper: getComputedStyle(board.querySelector('.vesper-drawing-paper') ?? board).backgroundColor,
  ink: getComputedStyle(board.querySelector('.vesper-drawing-stage') ?? board).color,
});
