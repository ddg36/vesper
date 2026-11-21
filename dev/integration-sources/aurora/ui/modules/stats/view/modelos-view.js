const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;
import { BarList, Sparkline, Donut } from '../../../components/charts/index.js';
import { ToolSection, MetricStrip, Metric } from '../../../components/advanced/tool-page/ToolPage.js';
import { getJSON } from '../../../components/shared/api.js';

function tokensPorModelo(modelosPorDia) {
  const acc = new Map();
  for (const r of modelosPorDia || []) {
    acc.set(r.modelo_id, (acc.get(r.modelo_id) || 0) + (r.tokens || 0));
  }
  return [...acc.entries()].map(([modelo_id, tokens]) => ({ modelo_id, tokens })).sort((a, b) => b.tokens - a.tokens);
}

export default function ModelosView({ stats }) {
  const dias = stats.mensajes_por_dia || [];
  const tokensValores = dias.map(d => d.tokens);
  const labels = dias.map(d => d.fecha.slice(5));
  const porModelo = tokensPorModelo(stats.modelos_por_dia);

  const [precio, setPrecio] = useState(0);
  const [moneda, setMoneda] = useState('USD');
  useEffect(() => {
    getJSON('/db/ajustes').then(a => {
      if (a?.precio_kwh) setPrecio(parseFloat(a.precio_kwh) || 0);
      if (a?.moneda) setMoneda(a.moneda);
    }).catch(() => {});
  }, []);

  const energia = stats.modelos_energia || [];
  const energiaTotalWh = energia.reduce((s, e) => s + (e.wh || 0), 0);
  const costoEnergia = (energiaTotalWh / 1000) * precio;

  return html`
    <div class="flex flex-col gap-4">
      <${MetricStrip}>
        <${Metric} icon="braces" label="Tokens totales" value=${stats.tokens_total} accent />
        <${Metric} icon="inbox" label="Mensajes totales" value=${stats.mensajes_total} />
        <${Metric} icon="prompt" label="Chats totales" value=${stats.chats_total} />
        <${Metric} icon="clock" label="Duración media sesión (s)" value=${Math.round((stats.sesion_duracion_avg || 0) / 1000)} />
      <//>

      <div class="flex flex-col gap-4">
        <${ToolSection} title="Tokens por día" description="Últimos 30 días, todos los modelos.">
          <${Sparkline} values=${tokensValores} labels=${labels} />
        <//>

        <${ToolSection} title="Chats por modelo" description="Cuántos chats abrió cada modelo.">
          <${BarList} items=${stats.modelos_usados || []} getLabel=${m => m.modelo_id} getValue=${m => m.n} />
        <//>
      </div>

      <div class="flex flex-col gap-4">
        <${ToolSection} title="Tokens por modelo (30d)" description="Distribución de consumo reciente.">
          <${Donut} items=${porModelo} getLabel=${m => m.modelo_id} getValue=${m => m.tokens} />
        <//>

        <${ToolSection} title="Mensajes por día" description="Volumen de conversación reciente.">
          <${Sparkline} values=${dias.map(d => d.mensajes)} labels=${labels} color="var(--aurora-success)" />
        <//>
      </div>

      <${ToolSection} title="Energía por modelo local (30d)" description="Solo modelos corridos en este equipo (llama.cpp/exl3); los de nube no consumen watts propios.">
        ${energia.length === 0 && html`<div class="text-xs" style="color:var(--aurora-text-dim);">Sin modelos locales activos en los últimos 30 días.<//>`}
        ${energia.length > 0 && html`
          <div class="text-xs mb-2" style="color:var(--aurora-text-dim);">
            Total: <span class="font-mono" style="color:var(--aurora-text);">${energiaTotalWh.toFixed(1)} Wh<//>
            ${precio > 0 && html` · <span class="font-mono" style="color:var(--aurora-text);">${costoEnergia.toFixed(3)} ${moneda}<//>`}
          </div>
          <${BarList} items=${energia} getLabel=${e => e.modelo_id} getValue=${e => e.wh || 0}
            formatValue=${v => `${v.toFixed(1)} Wh`} color="var(--aurora-warning)" />
        `}
      <//>
    </div>
  `;
}
