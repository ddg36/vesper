// Gauge radial SVG generico, usado por el monitor de hardware del footer y
// por las vistas de estadisticas. Todo el color sale de tokens semanticos de
// Aurora para seguir tema/HUD/modo claro sin ramas.
const html = (...args) => globalThis.html(...args);

const R = 28;
const CX = 36;
const CY = 38;
const ARC_LEN = Math.PI * R;
const ARC_PATH = `M ${CX - R} ${CY} A ${R} ${R} 0 0 1 ${CX + R} ${CY}`;

export const GAUGE_OK = 'var(--aurora-success)';
export const GAUGE_WARN = 'var(--aurora-warning)';
export const GAUGE_HOT = 'var(--aurora-error)';
export const GAUGE_DIM = 'var(--aurora-text-dim)';

export function gaugeTone(valor, warn, hot) {
  if (valor == null || !Number.isFinite(valor)) return GAUGE_DIM;
  if (valor >= hot) return GAUGE_HOT;
  if (valor >= warn) return GAUGE_WARN;
  return GAUGE_OK;
}

export function Gauge({ value, max = 100, unit = '', label, color }) {
  const ok = value != null && Number.isFinite(value);
  const pct = ok ? Math.max(0, Math.min(1, value / max)) : 0;
  const dash = ARC_LEN * pct;
  const shown = ok ? String(Math.round(value)) : '—';
  return html`
    <div class="au-hw-gauge flex flex-col items-center">
      <svg viewBox="0 0 72 46" width="72" height="46" aria-hidden="true">
        <path d=${ARC_PATH} fill="none" stroke="var(--aurora-border-strong)" stroke-width="6" stroke-linecap="round"/>
        <path d=${ARC_PATH} fill="none" stroke=${color || GAUGE_OK} stroke-width="6" stroke-linecap="round"
              stroke-dasharray=${`${dash} ${ARC_LEN}`}/>
        <text x=${CX} y=${CY - 4} text-anchor="middle"
              style="fill:var(--aurora-text);font:700 15px var(--aurora-font-mono)">${shown}</text>
        <text x=${CX} y=${CY + 7} text-anchor="middle"
              style="fill:var(--aurora-text-dim);font:400 7px var(--aurora-font-mono)">${unit}</text>
      </svg>
      <div class="au-hw-gauge-label">${label}</div>
    </div>
  `;
}

export default Gauge;
