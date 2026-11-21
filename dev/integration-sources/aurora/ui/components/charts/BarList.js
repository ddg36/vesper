// Lista de barras horizontales, generica para distribuciones (prompts top,
// modelos usados, herramientas, etc). Reemplaza el `Barra` local que vivia
// duplicado en el modulo de stats.
const html = (...args) => globalThis.html(...args);

export function BarList({ items = [], getLabel = i => i.label, getValue = i => i.valor, formatValue = v => v, color = 'var(--aurora-accent)' }) {
  const max = Math.max(1, ...items.map(getValue));
  if (!items.length) return html`<div class="text-xs text-white/30">Sin datos</div>`;
  return html`
    <div class="au-barlist">
      ${items.map((item, i) => {
        const valor = getValue(item) || 0;
        const pct = max > 0 ? Math.round((valor / max) * 100) : 0;
        return html`
          <div class="mb-1.5" key=${i}>
            <div class="flex justify-between text-xs mb-0.5">
              <span class="text-white/70 truncate">${getLabel(item)}</span>
              <span class="text-white/40">${formatValue(valor)}</span>
            </div>
            <div class="h-1.5 bg-white/5 rounded overflow-hidden">
              <div class="h-full rounded" style=${`width:${pct}%;background:${color}`} />
            </div>
          </div>
        `;
      })}
    </div>
  `;
}

export default BarList;
