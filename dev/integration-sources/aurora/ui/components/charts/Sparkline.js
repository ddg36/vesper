// Linea de serie temporal SVG, sin dependencias. Pensada para series diarias
// (mensajes/tokens/watts por dia) o buffers en vivo (watts en tiempo real).
const html = (...args) => globalThis.html(...args);

export function Sparkline({ values = [], width = 280, height = 64, color = 'var(--aurora-accent)', fill = true, labels = [] }) {
  const n = values.length;
  if (n < 2) return html`<div class="text-xs text-white/30" style=${`height:${height}px;display:flex;align-items:center`}>Sin datos suficientes</div>`;
  const max = Math.max(...values, 0);
  const min = Math.min(...values, 0);
  const range = max - min || 1;
  const stepX = width / (n - 1);
  const pts = values.map((v, i) => {
    const x = i * stepX;
    const y = height - ((v - min) / range) * height;
    return [x, y];
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${width},${height} L0,${height} Z`;
  return html`
    <div class="au-sparkline">
      <svg viewBox=${`0 0 ${width} ${height}`} width="100%" height=${height} preserveAspectRatio="none">
        ${fill && html`<path d=${area} fill=${color} opacity="0.12" stroke="none"/>`}
        <path d=${line} fill="none" stroke=${color} stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>
      </svg>
      ${labels.length > 0 && html`
        <div class="flex justify-between text-[10px] text-white/30 mt-0.5">
          <span>${labels[0]}</span>
          <span>${labels[labels.length - 1]}</span>
        </div>
      `}
    </div>
  `;
}

export default Sparkline;
