const { useState, useEffect } = globalThis.preactHooks;

import {
  agenteEstado, agentePasos, agenteCapturaN, agenteAbierto, agenteNoVisto,
  agenteTarea, agenteAcoplado, controlarAgente,
} from '../shared/agent-eye.js';
import { Button } from '../Button.js';
import { Icon } from '../Icon.js';

const ESTADOS = {
  corriendo: { label: 'ejecutando', cls: 'text-aurora-accent' },
  pausado:   { label: 'pausado',    cls: 'text-aurora-warning' },
  fin:       { label: 'completado', cls: 'text-aurora-success' },
  error:     { label: 'error',      cls: 'text-aurora-error' },
  abortado:  { label: 'abortado',   cls: 'text-aurora-error' },
  idle:      { label: 'inactivo',   cls: 'text-aurora-text-muted' },
};

export function AgentEye() {
  const [, force] = useState(0);
  const [controlando, setControlando] = useState(false);
  const [controlError, setControlError] = useState('');
  useEffect(() => {
    const unsubs = [agenteEstado, agentePasos, agenteCapturaN, agenteAbierto, agenteNoVisto, agenteTarea, agenteAcoplado]
      .map(signal => signal.subscribe(() => force(value => value + 1)));
    return () => unsubs.forEach(unsub => unsub());
  }, []);

  const estado = agenteEstado.value;
  const pasos = agentePasos.value;
  const abierto = agenteAbierto.value;
  const tarea = agenteTarea.value;
  const est = ESTADOS[estado] || ESTADOS.idle;
  const capturaN = agenteCapturaN.value;
  const corriendo = estado === 'corriendo';
  const pausado = estado === 'pausado';

  const runControl = async (action) => {
    setControlando(true);
    setControlError('');
    try { await controlarAgente(action); }
    catch (error) { setControlError(error?.message || String(error)); }
    finally { setControlando(false); }
  };

  if (agenteAcoplado.value) return null;
  if (!abierto && estado === 'idle' && !pasos.length) return null;

  if (!abierto) {
    return html`
      <button class="" title="Agent Eye — agente de browser"
        onClick=${() => { agenteAbierto.value = true; agenteNoVisto.value = false; }}>
        <${Icon} name="eye" size=${18} />
        ${agenteNoVisto.value && html`<span class="absolute top-0 right-0 w-2.5 h-2.5 rounded-full bg-aurora-accent" />`}
      </button>`;
  }

  return html`
    <aside class="" aria-label="Actividad del agente de navegador">
      <div class="flex items-center gap-2 px-3 py-2 border-b border-aurora-border">
        <${Icon} name="eye" size=${16} />
        <span class="text-sm font-medium text-aurora-text flex-1">Agent Eye</span>
        <span class="text-xs ${est.cls}">● ${est.label}</span>
        <${Button} iconOnly icon="close" title="Cerrar Agent Eye" class=""
          onClick=${() => { agenteAbierto.value = false; agenteNoVisto.value = false; }} />
      </div>

      ${tarea && html`
        <div class="">
          <div class="">${tarea.objective || 'Tarea de navegador'}</div>
          <div class="">
            <span>${tarea.steps || 0}/${tarea.max_steps || '—'} pasos</span>
            ${tarea.target_title && html`<span class="truncate">${tarea.target_title}</span>`}
          </div>
          ${tarea.target_url && html`<div class="" title=${tarea.target_url}>${tarea.target_url}</div>`}
        </div>`}

      ${capturaN > 0 && html`
        <img class="w-full max-h-40 object-contain object-top bg-aurora-bg border-b border-aurora-border"
          src="${globalThis.AURORA_BASE}/tools/browser_task/captura?token=${encodeURIComponent(globalThis.AURORA_TOKEN())}&v=${capturaN}"
          alt="Captura de la pestaña controlada por el agente" />`}

      <div class="flex-1 min-h-0 overflow-y-auto px-3 py-2 flex flex-col gap-1">
        ${pasos.length === 0 && html`<div class="text-xs text-aurora-text-muted">Sin actividad.</div>`}
        ${pasos.map((paso, index) => html`
          <div class="" data-status=${paso.status || ''} key=${`${paso.ts || 0}-${index}`}>
            <span class="">${paso.status === 'running' ? '○' : paso.status === 'error' || paso.status === 'exhausted' ? '×' : '●'}</span>
            <div class="min-w-0">
              <div><span class="text-aurora-text-muted">${paso.action || paso.tipo}</span> · ${paso.mensaje || ''}</div>
              ${(paso.target_url || paso.url) && html`<div class="text-aurora-text-muted truncate">${paso.target_url || paso.url}</div>`}
            </div>
          </div>`)}
      </div>

      ${controlError && html`<div class="" role="alert">${controlError}</div>`}

      ${(corriendo || pausado) && html`
        <div class="flex gap-2 px-3 py-2 border-t border-aurora-border">
          ${corriendo && html`
            <${Button} size="sm" icon="pause" class="flex-1" disabled=${controlando}
              onClick=${() => runControl('pause')}>Pausar</${Button}>`}
          ${pausado && html`
            <${Button} size="sm" icon="play" class="flex-1" disabled=${controlando}
              onClick=${() => runControl('resume')}>Reanudar</${Button}>`}
          <${Button} size="sm" icon="stop" variant="danger" class="flex-1" disabled=${controlando}
            onClick=${() => runControl('abort')}>Abortar</${Button}>
        </div>`}
    </aside>`;
}
