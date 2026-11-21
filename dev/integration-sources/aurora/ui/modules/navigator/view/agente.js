const html = (...args) => globalThis.html(...args);
const { useState, useEffect, useCallback } = globalThis.preactHooks;

import { Button } from '../../../components/basics/button/Button.js';
import { Icon } from '../../../components/basics/_shared/Icon.js';
import { Empty } from '../../../components/basics/empty/Empty.js';
import { Badge } from '../../../components/basics/badge/Badge.js';
import { Textarea } from '../../../components/basics/textarea/Textarea.js';
import { postJSON } from '../../../components/shared/api.js';
import {
  agenteEstado, agentePasos, agenteCapturaN, agenteTarea, agenteAcoplado,
  controlarAgente,
} from '../../../components/shared/agent-eye.js';
import { cargarSesiones, fechaCorta } from '../../webnavigator/scripts/sesion.js';
import { cargarLog, TIPO_COLOR } from '../../webnavigator/scripts/log.js';
import { cargarCapturas } from '../../webnavigator/scripts/capturas.js';

function EventRow({ item, sequence }) {
  const message = item.mensaje || item.resultado || '';
  const kind = item.action || item.tipo || 'evento';
  const url = item.target_url || item.url;
  return html`
    <div class="navigator-event" data-status=${item.status || ''}>
      <span class="navigator-event-sequence">#${item.id ?? sequence}</span>
      <span class=${`navigator-event-type ${TIPO_COLOR[kind] || ''}`}>${kind}</span>
      <div class="navigator-event-content">
        <span>${message}</span>
        ${url && html`<a href=${url} target="_blank" rel="noreferrer"><${Icon} name="globe" size=${12}/>${url}</a>`}
      </div>
    </div>`;
}

// Se expone para que la AI view de Navigator use el mismo motor CDP que Pi.
export function crearControladorAgente() {
  const ref = { current: null };
  return {
    ref,
    acciones: {
      status: {
        description: 'Devuelve la tarea CDP activa, su target y progreso.',
        readOnly: true,
        run: () => ref.current?.status?.() || { disponible: false },
      },
      list_runs: {
        description: 'Lista las ejecuciones de navegador persistidas en Aurora.',
        readOnly: true,
        run: () => ref.current?.listRuns?.() || [],
      },
      execute: {
        description: 'Crea una browser_task CDP aprobada. Continúa con browser_task_step hasta verificar y finalizar.',
        input: { objective: { type: 'string', required: true, maxLength: 4000 } },
        risk: 'external-navigation',
        run: async ({ objective }) => {
          if (!ref.current?.execute) throw new Error('El cajón Agente del Navigator no está montado');
          return ref.current.execute(String(objective || '').trim());
        },
      },
      control: {
        description: 'Pausa, reanuda o aborta la tarea CDP activa.',
        input: { action: { type: 'string', required: true, enum: ['pause', 'resume', 'abort'] } },
        risk: 'external-navigation',
        run: ({ action }) => ref.current?.control?.(action),
      },
    },
  };
}

export default function AgentePanel({ controlador, onClose }) {
  const [, force] = useState(0);
  const [sesiones, setSesiones] = useState([]);
  const [sesion, setSesion] = useState(null);
  const [log, setLog] = useState([]);
  const [capturas, setCapturas] = useState([]);
  const [tab, setTab] = useState('live');
  const [err, setErr] = useState('');
  const [objetivo, setObjetivo] = useState('');
  const [iniciando, setIniciando] = useState(false);
  const [controlando, setControlando] = useState(false);

  useEffect(() => {
    agenteAcoplado.value = true;
    const unsubs = [agenteEstado, agentePasos, agenteCapturaN, agenteTarea]
      .map(signal => signal.subscribe(() => force(value => value + 1)));
    return () => {
      agenteAcoplado.value = false;
      unsubs.forEach(unsub => unsub());
    };
  }, []);

  const tarea = agenteTarea.value;
  const liveLog = agentePasos.value;
  const capturaN = agenteCapturaN.value;
  const estado = agenteEstado.value;
  const ejecutando = estado === 'corriendo' || estado === 'pausado';

  const recargarSesiones = useCallback(() => {
    cargarSesiones().then(setSesiones).catch(error => setErr(error.message));
  }, []);
  useEffect(() => { recargarSesiones(); }, [recargarSesiones]);
  useEffect(() => {
    if (estado === 'fin' || estado === 'abortado' || estado === 'error') recargarSesiones();
  }, [estado, recargarSesiones]);

  useEffect(() => {
    const id = sesion?.id || null;
    cargarLog(id).then(rows => setLog([...rows].reverse())).catch(() => setLog([]));
    cargarCapturas(id).then(setCapturas).catch(() => setCapturas([]));
  }, [sesion]);

  const ejecutar = useCallback(async valor => {
    const value = String(valor ?? objetivo).trim();
    if (!value) throw new Error('El objetivo no puede estar vacío');
    if (ejecutando || iniciando) throw new Error('Ya hay una tarea CDP activa');
    setObjetivo(value);
    setErr('');
    setIniciando(true);
    setTab('live');
    setSesion(null);
    try {
      const response = await postJSON('/tools/browser_task/run', {
        arguments: { objective: value, max_steps: 30 },
      });
      if (!response?.ok) throw new Error(response?.error || 'No se pudo crear browser_task');
      return {
        task_id: response.data?.task_id,
        nav_session_id: response.data?.nav_session_id,
        objective: value,
        status: 'active',
        next: 'Continúa con browser_task_step y termina con finish.',
      };
    } catch (error) {
      setErr(error?.message || String(error));
      throw error;
    } finally {
      setIniciando(false);
    }
  }, [objetivo, ejecutando, iniciando]);

  const control = useCallback(async action => {
    setControlando(true);
    setErr('');
    try { return await controlarAgente(action); }
    catch (error) { setErr(error?.message || String(error)); throw error; }
    finally { setControlando(false); }
  }, []);

  useEffect(() => {
    if (!controlador) return undefined;
    controlador.current = {
      execute: ejecutar,
      control,
      status: () => ({ disponible: true, estado, task: tarea, liveEvents: liveLog.length }),
      listRuns: () => sesiones.map(item => ({
        id: item.id, objetivo: item.objetivo, inicio: item.inicio,
        fin: item.fin, resultado: item.resultado,
      })),
    };
    return () => { if (controlador.current?.execute === ejecutar) controlador.current = null; };
  }, [controlador, ejecutar, control, estado, tarea, liveLog.length, sesiones]);

  const verSesion = item => {
    setSesion(item);
    setTab('log');
  };
  const volverEnVivo = () => { setSesion(null); setTab('live'); };
  const historialVisible = sesiones.filter(item => item.id !== tarea?.nav_session_id);
  const stageTitle = tab === 'live'
    ? tarea?.objective || 'Actividad CDP en vivo'
    : sesion?.objetivo || 'Actividad reciente';
  const statusTone = estado === 'error' || estado === 'abortado' ? 'destructive'
    : estado === 'pausado' ? 'secondary'
      : estado === 'fin' ? 'outline' : 'secondary';

  return html`
    <aside class="flex flex-col h-full min-h-0" style="width:340px;flex:0 0 340px;border-left:1px solid var(--aurora-border);background:var(--aurora-surface-1);">
      <header class="flex items-center gap-2 px-3 py-2" style="border-bottom:1px solid var(--aurora-border);">
        <span class="flex items-center gap-1.5 text-sm font-medium" style="color:var(--aurora-text);"><${Icon} name="eye" size=${13}/> Agent Eye</span>
        <span class="flex-1"></span>
        ${tarea && html`<${Badge} variant=${statusTone}>${estado}<//>`}
        <${Button} variant="ghost" size="sm" iconOnly icon="close" title="Cerrar cajón" onClick=${onClose} />
      </header>

      <div class="flex flex-col gap-2 px-3 py-2" style="border-bottom:1px solid var(--aurora-border);">
        <${Textarea} value=${objetivo} rows="3" class="navigator-objective"
          placeholder="Describe un resultado verificable para que Pi lo complete con CDP."
          onInput=${event => setObjetivo(event.currentTarget.value)}
          onKeyDown=${event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); ejecutar().catch(() => {}); } }} />
        <${Button} icon="play" variant="primary" disabled=${ejecutando || iniciando || !objetivo.trim()}
          onClick=${() => ejecutar().catch(() => {})}>${iniciando ? 'Preparando…' : 'Preparar tarea CDP'}</${Button}>
        <small class="navigator-hint" style="color:var(--aurora-text-dim);font-size:10.5px;">Pi recibe el task_id, ejecuta los pasos y deja evidencia en este historial.</small>
        ${err && html`<div class="navigator-error" role="alert">${err}</div>`}
      </div>

      <div class="navigator-runs">
        <button class=${`navigator-run ${tab === 'live' ? 'is-active is-live' : ''}`} onClick=${volverEnVivo}>
          <${Icon} name=${ejecutando ? 'refresh' : 'eye'} size=${13}/><span><strong>${tarea?.objective || 'Actividad en vivo'}</strong><small>${tarea ? `${tarea.steps || 0}/${tarea.max_steps || '—'} pasos · ${estado}` : 'Sin tarea activa'}</small></span></button>
        ${historialVisible.map(item => html`<button key=${item.id} class=${`navigator-run ${sesion?.id === item.id && tab !== 'live' ? 'is-active' : ''}`} onClick=${() => verSesion(item)}>
          <${Icon} name=${item.fin ? 'check' : 'clock'} size=${13}/><span><strong>${item.objetivo || `Ejecución #${item.id}`}</strong><small>#${item.id} · ${fechaCorta(item.inicio)}</small></span></button>`)}
        ${historialVisible.length === 0 && !tarea && html`<${Empty} icon="history" title="Sin ejecuciones">La primera tarea crea una línea de tiempo.<//>`}
      </div>

      <div class="flex flex-col flex-1 min-h-0">
        <div class="navigator-stage-tabs">
          <strong class="text-xs truncate" style="color:var(--aurora-text);">${stageTitle}</strong>
          <span class="flex-1"></span>
          ${tab !== 'live'
            ? html`<${Button} size="sm" active=${tab === 'log'} onClick=${() => setTab('log')}>Eventos ${log.length}<//><${Button} size="sm" active=${tab === 'capturas'} onClick=${() => setTab('capturas')}>Evidencia ${capturas.length}<//>`
            : tarea && html`<${Badge} variant=${statusTone}>${tarea.steps || 0}/${tarea.max_steps || '—'}<//>`}
        </div>

        ${tab === 'live' && tarea && html`
          <div class="flex items-center justify-between gap-2 px-3 py-1.5 text-xs" style="border-bottom:1px solid var(--aurora-border);color:var(--aurora-text-dim);">
            <span class="flex items-center gap-1.5 truncate"><${Icon} name="globe" size=${12}/>${tarea.target_title || 'Esperando pestaña'}</span>
            ${tarea.target_url && html`<a href=${tarea.target_url} target="_blank" rel="noreferrer" class="truncate" style="color:var(--aurora-accent);">${tarea.target_url}</a>`}
          </div>`}

        ${tab === 'live' && capturaN > 0 && html`
          <img class="w-full" style="object-fit:contain;border-bottom:1px solid var(--aurora-border);"
            src="${globalThis.AURORA_BASE}/tools/browser_task/captura?token=${encodeURIComponent(globalThis.AURORA_TOKEN())}&v=${capturaN}"
            alt="Última evidencia visual de la tarea CDP" />`}

        <div class="flex-1 min-h-0 overflow-auto">
          ${tab === 'live' && html`${liveLog.length === 0 && html`<${Empty} icon="clock" title="Esperando tarea">Los pasos CDP aparecerán aquí.<//>`}${liveLog.map((item, index) => html`<${EventRow} key=${`${item.ts || 0}-${index}`} item=${item} sequence=${index + 1}/>`)} `}
          ${tab === 'log' && html`${log.length === 0 && html`<${Empty} icon="history" title="Sin eventos">Elige una ejecución del historial.<//>`}${log.map(item => html`<${EventRow} key=${item.id} item=${item} sequence=${item.id}/>`)} `}
          ${tab === 'capturas' && html`${capturas.length === 0 && html`<${Empty} icon="camera" title="Sin evidencia visual">Las capturas solicitadas por Pi aparecerán aquí.<//>`}${capturas.map(item => html`
            <article key=${item.id} class="navigator-evidence">
              <div><${Icon} name="camera" size=${13}/><strong>${item.titulo || 'Captura CDP'}</strong></div>
              ${item.tiene_imagen && html`<img class="w-full" style="border-radius:var(--aurora-radius-sm);margin-top:6px;"
                src="${globalThis.AURORA_BASE}/db/nav/capturas/${item.id}/imagen?token=${encodeURIComponent(globalThis.AURORA_TOKEN())}"
                alt=${item.titulo || 'Evidencia visual CDP'} />`}
              ${item.url && html`<a href=${item.url} target="_blank" rel="noreferrer">${item.url}</a>`}
              ${item.rect_json && html`<code>${item.rect_json}</code>`}
            </article>`)}`}
        </div>

        ${tab === 'live' && ejecutando && html`
          <footer class="flex items-center gap-2 px-3 py-2" style="border-top:1px solid var(--aurora-border);">
            ${estado === 'corriendo' && html`<${Button} size="sm" icon="pause" disabled=${controlando} onClick=${() => control('pause').catch(() => {})}>Pausar</${Button}>`}
            ${estado === 'pausado' && html`<${Button} size="sm" icon="play" disabled=${controlando} onClick=${() => control('resume').catch(() => {})}>Reanudar</${Button}>`}
            <${Button} size="sm" icon="stop" variant="danger" disabled=${controlando} onClick=${() => control('abort').catch(() => {})}>Abortar</${Button}>
          </footer>`}
      </div>
    </aside>`;
}
