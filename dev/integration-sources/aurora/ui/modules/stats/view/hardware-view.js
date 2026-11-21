const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;
import { Gauge, gaugeTone, Sparkline } from '../../../components/charts/index.js';
import { ToolSection, MetricStrip, Metric } from '../../../components/advanced/tool-page/ToolPage.js';
import { getJSON, putJSON } from '../../../components/shared/api.js';
import { PERFILES_ENERGIA, perfilPorId } from '../scripts/perfiles-energia.js';
import { NativeSelect } from '../../../components/basics/native-select/NativeSelect.js';
import { Input } from '../../../components/basics/input/Input.js';

const MAX_MUESTRAS = 40;

function Fila({ label, children }) {
  return html`
    <div class="flex justify-between items-center gap-2 text-xs py-0.5 min-w-0">
      <span class="flex-shrink-0" style="color:var(--aurora-text-dim);">${label}<//>
      <strong class="font-mono truncate min-w-0" style="color:var(--aurora-text);">${children}<//>
    </div>
  `;
}

export default function HardwareView() {
  const [hw, setHw] = useState(null);
  const [historial, setHistorial] = useState([]);
  const [perfilId, setPerfilId] = useState('custom');
  const [precio, setPrecio] = useState('');
  const [moneda, setMoneda] = useState('USD');

  useEffect(() => {
    getJSON('/db/ajustes').then(a => {
      if (a?.precio_kwh) setPrecio(a.precio_kwh);
      if (a?.moneda) setMoneda(a.moneda);
      if (a?.perfil_energia) setPerfilId(a.perfil_energia);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const d = await getJSON('/hardware');
        if (!alive) return;
        setHw(d);
        const w = d?.power?.total_w;
        if (w != null) setHistorial(prev => [...prev.slice(-(MAX_MUESTRAS - 1)), w]);
      } catch { /* silencio: se reintenta en el siguiente tick */ }
    };
    load();
    const id = setInterval(load, 3000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const aplicarPerfil = (id) => {
    setPerfilId(id);
    putJSON('/db/ajustes/perfil_energia', { valor: id }).catch(() => {});
    const perfil = perfilPorId(id);
    if (perfil && id !== 'custom') {
      setPrecio(String(perfil.precio_kwh));
      setMoneda(perfil.moneda);
      putJSON('/db/ajustes/precio_kwh', { valor: String(perfil.precio_kwh) }).catch(() => {});
      putJSON('/db/ajustes/moneda', { valor: perfil.moneda }).catch(() => {});
    }
  };

  const guardarPrecio = (v) => {
    setPrecio(v);
    setPerfilId('custom');
    putJSON('/db/ajustes/precio_kwh', { valor: v }).catch(() => {});
  };
  const guardarMoneda = (v) => {
    setMoneda(v);
    putJSON('/db/ajustes/moneda', { valor: v }).catch(() => {});
  };

  const cpu = hw?.cpu || {};
  const gpu = hw?.gpu || {};
  const ram = hw?.ram || {};
  const watts = hw?.power?.total_w ?? null;
  const kwhDia = watts != null ? (watts * 24) / 1000 : null;
  const precioNum = parseFloat(precio) || 0;
  const costoDia = kwhDia != null ? kwhDia * precioNum : null;
  const costoMes = costoDia != null ? costoDia * 30 : null;

  return html`
    <div class="flex flex-col gap-4">
      <${MetricStrip}>
        <${Metric} icon="spark" label="Consumo actual" value=${watts != null ? `${watts.toFixed(1)} W` : '—'} accent />
        <${Metric} icon="clock" label="Estimado/día" value=${kwhDia != null ? `${kwhDia.toFixed(2)} kWh` : '—'} />
        <${Metric} icon="tag" label="Costo/día" value=${costoDia != null ? `${costoDia.toFixed(2)} ${moneda}` : '—'} />
        <${Metric} icon="tag" label="Costo/mes" value=${costoMes != null ? `${costoMes.toFixed(2)} ${moneda}` : '—'} />
      <//>

      <div class="flex flex-col gap-4">
        <${ToolSection} title="Estado en vivo" description="Uso y temperatura de CPU/GPU.">
          <div class="grid grid-cols-2 gap-1.5">
            <${Gauge} label="CPU temp" unit="°C" value=${cpu.temp} max=${100} color=${gaugeTone(cpu.temp, 70, 85)}/>
            <${Gauge} label="GPU temp" unit="°C" value=${gpu.temp} max=${100} color=${gaugeTone(gpu.temp, 75, 88)}/>
            <${Gauge} label="CPU uso" unit="%" value=${cpu.usage} max=${100} color=${gaugeTone(cpu.usage, 75, 92)}/>
            <${Gauge} label="GPU uso" unit="%" value=${gpu.usage} max=${100} color=${gaugeTone(gpu.usage, 80, 95)}/>
          </div>
          <div class="mt-2">
            <${Fila} label="RAM">${ram.used ?? '—'} / ${ram.total ?? '—'} GB<//>
            ${cpu.freq_mhz != null && html`<${Fila} label="CPU freq">${(cpu.freq_mhz / 1000).toFixed(2)} GHz<//>`}
            ${gpu.name && html`<${Fila} label="GPU">${gpu.name}<//>`}
          </div>
        <//>

        <${ToolSection} title="Consumo en tiempo real" description="Últimas muestras (cada 3s).">
          <${Sparkline} values=${historial} color="var(--aurora-warning)" />
        <//>
      </div>

      <${ToolSection} title="Perfil de electricidad" description="Precio de referencia por país para estimar el costo. Ajustable a mano.">
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <${NativeSelect} value=${perfilId} onChange=${e => aplicarPerfil(e.target.value)}>
            ${PERFILES_ENERGIA.map(p => html`<option value=${p.id}>${p.pais}</option>`)}
          <//>
          <label style="color:var(--aurora-text-dim);">Precio kWh<//>
          <${Input} type="number" step="0.01" value=${precio} className="w-20" onChange=${e => guardarPrecio(e.target.value)} />
          <${Input} type="text" value=${moneda} maxlength="4" className="w-14 uppercase" onChange=${e => guardarMoneda(e.target.value.toUpperCase())} />
        </div>
      <//>
    </div>
  `;
}
