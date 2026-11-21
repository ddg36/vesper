const html = (...args) => globalThis.html(...args);

import { instruccion, guardarInstruccion } from '../scripts/chat/instrucciones.js';

const { useState, useRef } = globalThis.preactHooks;

// Panel de parámetros del modelo. La "Instrucción de sistema" es el SYSTEM.md
// nativo de Pi: el mismo archivo que Pi carga al arrancar. El botón Guardar
// escribe ESE archivo. Nada más.
//
// Sin reload, sin hook, sin inyección por turno. Pi ya sabe cuándo leer su
// propio SYSTEM.md (al iniciar una conversación / al construir el runtime del
// agente). Forzar un reload desde acá duplicaría la lógica de Pi y expondría
// su CLI dentro del chat, que es justo lo que Aurora no debe hacer. Aurora
// escribe el archivo; Pi lo consume cuando le toca.

export function ParamsPanel({ instruccionVal, path, existe, cargando }) {
  const [estado, setEstado] = useState('idle'); // idle | guardando | guardado | error
  const [error, setError] = useState('');
  const timerRef = useRef(0);

  const onGuardar = async () => {
    setEstado('guardando');
    setError('');
    const res = await guardarInstruccion(instruccion.value);
    if (res.ok) {
      setEstado('guardado');
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setEstado('idle'), 2200);
    } else {
      setEstado('error');
      setError(res.error || 'No se pudo guardar');
    }
  };

  const etiqueta = {
    idle: 'Guardar',
    guardando: 'Guardando…',
    guardado: '✓ Guardado',
    error: '✗ Error · reintentar',
  }[estado] || 'Guardar';

  const deshabilitado = cargando || estado === 'guardando';

  return html`
    <div class="px-3.5 py-2.5">
      <div class="params-instruccion">
        <div class="justify-between mb-1 gap-2">
          <label class="text-[11px] text-aurora-text-dim">Instrucción de sistema <span class="opacity-60">· SYSTEM.md nativo de Pi</span></label>
          ${estado === 'error' && html`<span class="text-[10px] text-aurora-error" title=${error}>✗ ${error.slice(0, 40)}</span>`}
        </div>
        <textarea
          class="w-full resize-none text-[11px] bg-aurora-surface border border-aurora-border rounded text-aurora-text p-1.5 font-mono"
          rows="6"
          placeholder="Instrucción base para el modelo… (se guarda en el SYSTEM.md de Pi)"
          value=${instruccionVal}
          disabled=${cargando}
          onInput=${e => { instruccion.value = e.target.value; }}
        ></textarea>
        ${path && html`
          <div class="mt-1 text-[10px] text-aurora-text-dim opacity-60 font-mono truncate" title=${path}>
            ${existe ? '●' : '○'} ${path}
          </div>
        `}
        <div class="mt-2 gap-2">
          <button
            class="params-btn-primary px-3 py-1 text-[11px] rounded border border-aurora-accent bg-aurora-accent/15 text-aurora-text hover:bg-aurora-accent/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            disabled=${deshabilitado}
            onClick=${onGuardar}
          >${etiqueta}</button>
        </div>
      </div>
      <div class="mt-1.5 text-[10px] text-aurora-text-dim opacity-70">
        Pi lee este archivo al iniciar cada conversación. Muestreo y contexto los maneja pi + llama.cpp — /thinking y /model desde el chat.
      </div>
    </div>
  `;
}
