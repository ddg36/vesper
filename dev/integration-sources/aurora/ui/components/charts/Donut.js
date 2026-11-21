// Donut chart SVG simple para proporciones (modelos usados, destino de
// prompts, etc). Sin librerias externas.
const html = (...args) => globalThis.html(...args);

const PALETA = [
  'var(--aurora-accent)', 'var(--aurora-success)', 'var(--aurora-warning)',
  'var(--aurora-error)', 'var(--aurora-info, var(--aurora-accent))', 'var(--aurora-text-dim)',
];

export function Donut({ items = [], getLabel = i => i.label, getValue = i => i.valor, size = 96, thickness = 14 }) {
  const total = items.reduce((s, i) => s + (getValue(i) || 0), 0);
  if (!items.length || total <= 0) return html`<div class="text-xs text-white/30">Sin datos</div>`;
  const r = (size - thickness) / 2;
  const c = size / 2;
  const circumf = 2 * Math.PI * r;
  let offset = 0;
  const arcos = items.map((item, i) => {
    const valor = getValue(item) || 0;
    const frac = valor / total;
    const dash = frac * circumf;
    const el = html`
      <circle cx=${c} cy=${c} r=${r} fill="none" stroke=${PALETA[i % PALETA.length]}
        stroke-width=${thickness} stroke-dasharray=${`${dash} ${circumf - dash}`}
        stroke-dashoffset=${-offset} transform=${`rotate(-90 ${c} ${c})`} />
    `;
    offset += dash;
    return el;
  });
  return html`
    <div class="au-donut flex flex-wrap items-center gap-3">
      <svg width=${size} height=${size} viewBox=${`0 0 ${size} ${size}`} class="flex-shrink-0">${arcos}</svg>
      <div class="au-donut-legend text-xs min-w-0 flex-1">
        ${items.map((item, i) => html`
          <div class="flex items-center gap-1.5 mb-1 min-w-0" key=${i}>
            <span style=${`width:8px;height:8px;border-radius:2px;background:${PALETA[i % PALETA.length]};display:inline-block;flex-shrink:0`}></span>
            <span class="text-white/70 truncate min-w-0">${getLabel(item)}</span>
            <span class="text-white/40 flex-shrink-0">${getValue(item)}</span>
          </div>
        `)}
      </div>
    </div>
  `;
}

export default Donut;
