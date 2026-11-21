// Monitor de hardware: boton en el footer que despliega gauges SVG de
// CPU/GPU (temperatura y uso) + RAM. Lee /hardware cada 2 s mientras esta
// abierto.
//
// El popover se monta con useFloatingMenu (portal a document.body) y NO como
// hijo del footer: el .aurora-footer tiene overflow-x-auto y, con los temas
// HUD, recibe un `filter` que convierte cualquier ancestro en containing block
// y RECORTA un position:fixed. El portal escapa de ese clipping y ademas
// recalcula la posicion en scroll/resize.
//
// Todo el color sale de los tokens semanticos de Aurora (--aurora-surface-1,
// --aurora-text-dim, --aurora-success, ...) para que siga el tema, los HUD y
// el modo claro sin ramas. Nada de text-white/* ni hex fijos.
const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;

import { getJSON } from '../../../components/shared/api.js';
import { Icon } from '../../../components/Icon.js';
import { useFloatingMenu } from '../../../components/shared/iconButton.js';
import { Gauge, gaugeTone as toneDe } from '../../../components/charts/Gauge.js';

function fmtUptime(s) {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function Fila({ label, children }) {
  return html`
    <div class="">
      <span class="">${label}</span>
      <strong class="">${children}</strong>
    </div>
  `;
}

export function HardwareMeter() {
  const menu = useFloatingMenu({ anchor: 'above' });
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!menu.open) return;
    let alive = true;
    const load = async () => {
      try {
        const d = await getJSON('/hardware');
        if (alive) { setData(d); setErr(''); }
      } catch (e) {
        if (alive) setErr(e?.message || 'sin datos');
      }
    };
    load();
    const id = setInterval(load, 2000);
    return () => { alive = false; clearInterval(id); };
  }, [menu.open]);

  useEffect(() => {
    if (!menu.open) return;
    const onEsc = e => { if (e.key === 'Escape') menu.close(); };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [menu.open]);

  const cpu = data?.cpu || {};
  const gpu = data?.gpu || {};
  const ram = data?.ram || {};
  const power = data?.power || {};

  const resumen = cpu.temp != null ? `${Math.round(cpu.temp)}°`
    : (cpu.usage != null ? `${Math.round(cpu.usage)}%` : '··');

  return html`
    <div class="hw-meter">
      <button type="button" ref=${menu.anchorRef}
        class=${`footer-action flex items-center gap-1 px-2 h-8 rounded transition-colors cursor-pointer flex-shrink-0 whitespace-nowrap ${menu.open ? 'is-active' : ''}`}
        title="Monitor de hardware"
        aria-pressed=${menu.open ? 'true' : 'false'}
        onClick=${menu.toggle}>
        <${Icon} name="cpu" size=${15}/>
        <span class="">${resumen}</span>
      </button>

      <${menu.FloatingMenu}>
        <div class="">
          <div class="">
            <span class="">Monitor</span>
            <button type="button" class="" title="Cerrar" onClick=${menu.close}>
              <${Icon} name="close" size=${12}/>
            </button>
          </div>

          ${err && html`<div class="">${err}</div>`}

          <div class="au-hw-gauges">
            <${Gauge} label="CPU temp" unit="°C" value=${cpu.temp} max=${100}
              color=${toneDe(cpu.temp, 70, 85)}/>
            <${Gauge} label="GPU temp" unit="°C" value=${gpu.temp} max=${100}
              color=${toneDe(gpu.temp, 75, 88)}/>
            <${Gauge} label="CPU uso" unit="%" value=${cpu.usage} max=${100}
              color=${toneDe(cpu.usage, 75, 92)}/>
            <${Gauge} label="GPU uso" unit="%" value=${gpu.usage} max=${100}
              color=${toneDe(gpu.usage, 80, 95)}/>
          </div>

          <div class="">
            ${power.total_w != null && html`<${Fila} label="Consumo">${power.total_w.toFixed(1)} W</${Fila}>`}
            <${Fila} label="RAM">${ram.used ?? '—'} / ${ram.total ?? '—'} GB</${Fila}>
            ${cpu.freq_mhz != null && html`<${Fila} label="CPU freq">${(cpu.freq_mhz / 1000).toFixed(2)} GHz</${Fila}>`}
            ${cpu.threads != null && html`<${Fila} label="Núcleos">${cpu.cores ?? '—'}c / ${cpu.threads}t</${Fila}>`}
            ${gpu.name && html`<${Fila} label="GPU"><span class="" title=${gpu.name}>${gpu.name}</span></${Fila}>`}
            ${data?.uptime_s != null && html`<${Fila} label="Uptime">${fmtUptime(data.uptime_s)}</${Fila}>`}
            ${data?.battery != null && html`<${Fila} label="Batería">${data.battery}%</${Fila}>`}
          </div>
        </div>
      <//>
    </div>
  `;
}

export default HardwareMeter;
