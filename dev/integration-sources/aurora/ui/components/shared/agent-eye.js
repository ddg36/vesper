
import { onEvento } from './eventos-ws.js';
import { getJSON, postJSON } from './api.js';

const signal = globalThis.signal;

export const agenteEstado = signal('idle');
export const agentePasos = signal([]);
export const agenteCapturaN = signal(0);
export const agenteAbierto = signal(false);
export const agenteNoVisto = signal(false);
export const agenteTarea = signal(null);
export const agenteAcoplado = signal(false);

let iniciado = false;

export function initAgentEye() {
  if (iniciado) return;
  iniciado = true;
  onEvento('browser', (d) => {
    if (!d) return;
    if (d.tipo === 'captura') agenteCapturaN.value = d.n;
    if (d.tipo === 'control') {
      if (d.accion === 'pause') agenteEstado.value = 'pausado';
      if (d.accion === 'resume') agenteEstado.value = 'corriendo';
      if (d.accion === 'abort') agenteEstado.value = 'abortado';
    }
    if (d.tipo === 'task' || d.tipo === 'inicio') {
      agentePasos.value = [];
      agenteCapturaN.value = 0;
      agenteEstado.value = 'corriendo';
      agenteAbierto.value = true;
      agenteTarea.value = {
        id: d.task_id,
        objective: d.objetivo || '',
        max_steps: d.max_steps || 0,
        steps: 0,
        status: 'active',
      };
    } else if (d.tipo === 'done' || d.tipo === 'fin') {
      agenteEstado.value = 'fin';
    } else if (d.tipo === 'error') {
      agenteEstado.value = 'error';
    }
    if (agenteTarea.value && (!d.task_id || d.task_id === agenteTarea.value.id)) {
      agenteTarea.value = {
        ...agenteTarea.value,
        steps: d.step ?? agenteTarea.value.steps,
        status: d.status || agenteTarea.value.status,
        target_id: d.target_id || agenteTarea.value.target_id,
        target_title: d.target_title || agenteTarea.value.target_title,
        target_url: d.target_url || agenteTarea.value.target_url,
      };
    }
    agentePasos.value = [...agentePasos.value.slice(-49), { ...d, ts: Date.now() }];
    if (!agenteAbierto.value) agenteNoVisto.value = true;
  });

  // El bus es en vivo; este snapshot permite que Agent Eye sobreviva a un
  // reload de la UI mientras la tarea CDP continúa en el servidor.
  getJSON('/tools/browser_task/status').then(({ task }) => {
    if (!task) return;
    agenteTarea.value = task;
    agentePasos.value = task.events || [];
    agenteEstado.value = ({
      active: 'corriendo', paused: 'pausado', finished: 'fin',
      aborted: 'abortado', exhausted: 'error',
    })[task.status] || 'idle';
    if (task.status === 'active' || task.status === 'paused') agenteAbierto.value = true;
  }).catch(() => {});
}

export async function controlarAgente(accion) {
  const result = await postJSON('/tools/browser_task/control', { accion });
  if (!result?.ok) throw new Error(result?.error || 'No se pudo controlar la tarea');
  return result;
}
