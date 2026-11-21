const html = (...args) => globalThis.html(...args);
import { BarList, Sparkline, Donut } from '../../../components/charts/index.js';
import { ToolSection, MetricStrip, Metric } from '../../../components/advanced/tool-page/ToolPage.js';

export default function PromptsView({ stats }) {
  const dias = stats.prompts_por_dia || [];
  const valores = dias.map(d => d.n);
  const labels = dias.map(d => d.fecha.slice(5));

  return html`
    <div class="flex flex-col gap-4">
      <${MetricStrip}>
        <${Metric} icon="prompt" label="Prompts guardados" value=${stats.prompts_total} accent />
        <${Metric} icon="spark" label="Envíos últimos 30 días" value=${valores.reduce((a, b) => a + b, 0)} />
        <${Metric} icon="cloud" label="Convs cloud" value=${stats.cloud_convs_total} />
      <//>

      <div class="flex flex-col gap-4">
        <${ToolSection} title="Uso diario de prompts" description="Envíos de los últimos 30 días.">
          <${Sparkline} values=${valores} labels=${labels} />
        <//>

        <${ToolSection} title="Top 5 prompts" description="Los que más se reutilizan.">
          <${BarList} items=${stats.prompts_top5 || []} getLabel=${p => p.nombre} getValue=${p => p.usos || 0} />
        <//>
      </div>

      <div class="flex flex-col gap-4">
        <${ToolSection} title="Destino de envío" description="A qué proveedor se mandó cada prompt.">
          <${Donut} items=${stats.prompts_por_destino || []} getLabel=${d => d.destino_ai || 'sin destino'} getValue=${d => d.n} />
        <//>

        <${ToolSection} title="Herramientas más usadas" description="Sesiones por herramienta de Aurora.">
          <${BarList} items=${stats.herramientas_top || []} getLabel=${h => h.herramienta} getValue=${h => h.n} />
        <//>
      </div>
    </div>
  `;
}
