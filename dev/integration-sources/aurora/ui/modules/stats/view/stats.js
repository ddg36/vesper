const html = (...args) => globalThis.html(...args);
const { useState, useEffect } = globalThis.preactHooks;
import { cargarStats } from '../scripts/calcular.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { getJSON, putJSON } from '../../../components/shared/api.js';
import PromptsView from './prompts-view.js';
import ModelosView from './modelos-view.js';
import HardwareView from './hardware-view.js';
import { Spinner } from '../../../components/basics/spinner/Spinner.js';
import { ToggleGroup, ToggleGroupItem } from '../../../components/basics/toggle-group/ToggleGroup.js';
import { ToolPage, ToolHeader } from '../../../components/advanced/tool-page/ToolPage.js';

const SECCIONES = [
  { id: 'prompts', label: 'Prompts', icon: 'prompt' },
  { id: 'modelos', label: 'Modelos', icon: 'brain' },
  { id: 'hardware', label: 'Hardware', icon: 'cpu' },
];

export default function Stats() {
  const [stats, setStats] = useState(null);
  const [err, setErr] = useState('');
  const [seccion, setSeccion] = useState('prompts');

  useEffect(() => {
    cargarStats().then(setStats).catch(e => setErr(e.message));
    getJSON('/db/ajustes/stats_tab').then(r => { if (r?.valor) setSeccion(r.valor); }).catch(() => {});
  }, []);

  const cambiarSeccion = (id) => {
    if (!id) return;
    setSeccion(id);
    putJSON('/db/ajustes/stats_tab', { valor: id }).catch(() => {});
  };

  useEffect(() => registerAIView({
    id: 'stats',
    description: 'Lectura agregada de actividad, modelos, prompts y hardware de Aurora.',
    actions: {
      overview: { description: 'Devuelve el snapshot estadístico completo.', readOnly: true, run: async () => stats || cargarStats() },
      refresh: { description: 'Actualiza el snapshot estadístico visible.', readOnly: true, run: async () => { const next = await cargarStats(); setStats(next); return next; } },
    },
  }), [stats]);

  if (err) return html`<div class="text-center text-sm p-10" style="color:var(--aurora-error,#f87171);opacity:.8;">${err}<//>`;
  if (!stats) return html`<div class="flex items-center justify-center gap-2 text-sm p-10" style="color:var(--aurora-text-dim);"><${Spinner} size=${15} /><span>Cargando…<//><//>`;

  return html`
    <${ToolPage}>
      <${ToolHeader} icon="chart" eyebrow="Actividad" title="Estadísticas" description="Centro de control: prompts, modelos y hardware, cada uno con su vista propia." />

      <${ToggleGroup} type="single" value=${seccion} onValueChange=${cambiarSeccion}>
        ${SECCIONES.map(s => html`<${ToggleGroupItem} key=${s.id} value=${s.id} icon=${s.icon}>${s.label}<//>`)}
      <//>

      <div>
        ${seccion === 'prompts' && html`<${PromptsView} stats=${stats} />`}
        ${seccion === 'modelos' && html`<${ModelosView} stats=${stats} />`}
        ${seccion === 'hardware' && html`<${HardwareView} />`}
      </div>
    <//>
  `;
}
