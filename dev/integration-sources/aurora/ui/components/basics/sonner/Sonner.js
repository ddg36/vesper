const { html } = globalThis;
const { useState, useEffect } = globalThis.preactHooks;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// Store módulo-level (no componente) -- toast() se llama desde CUALQUIER
// lado sin pasar por props/Context, exactamente como el Sonner real.
// <Toaster/> se monta una sola vez y se suscribe a los cambios.
let toasts = [];
const listeners = new Set();

function notify() { listeners.forEach(fn => fn(toasts)); }

export function toast(message, options = {}) {
  const id = Date.now() + Math.random();
  const entry = { id, message, description: options.description, variant: options.variant || 'default' };
  toasts = [...toasts, entry];
  notify();
  const duration = options.duration ?? 3500;
  if (duration > 0) setTimeout(() => dismissToast(id), duration);
  return id;
}

toast.success = (message, options) => toast(message, { ...options, variant: 'success' });
toast.error = (message, options) => toast(message, { ...options, variant: 'error' });

function dismissToast(id) {
  toasts = toasts.filter(t => t.id !== id);
  notify();
}

export function Toaster({ position = 'bottom-right' }) {
  const [list, setList] = useState(toasts);
  useEffect(() => {
    listeners.add(setList);
    return () => listeners.delete(setList);
  }, []);

  return html`
    <div class=${['au-toaster', `au-toaster-${position}`].filter(Boolean).join(' ')}>
      ${list.map(t => html`
        <div key=${t.id} class=${['au-toast', t.variant !== 'default' && `au-toast-${t.variant}`].filter(Boolean).join(' ')}>
          <div class="au-toast-body">
            <strong class="au-toast-message">${t.message}<//>
            ${t.description && html`<span class="au-toast-description">${t.description}<//>`}
          </div>
          <button type="button" class="au-toast-close" onClick=${() => dismissToast(t.id)} aria-label="Cerrar">
            <${Icon} name="close" size=${12} />
          </button>
        </div>
      `)}
    </div>
  `;
}


import { Button } from '/ui/components/basics/button/Button.js';

export function Demo() {
  return html`
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap gap-2">
        <${Button} variant="outline" onClick=${() => toast('Evento creado')}>Toast básico<//>
        <${Button} variant="outline" onClick=${() => toast.success('Guardado', { description: 'Tus cambios se guardaron correctamente.' })}>Éxito<//>
        <${Button} variant="outline" onClick=${() => toast.error('Algo falló', { description: 'No se pudo conectar al servidor.' })}>Error<//>
      </div>
      <p style="margin:0;font-size:12px;color:var(--aurora-text-dim);">Los toasts aparecen abajo a la derecha del preview.<//>
      <${Toaster} />
    </div>
  `;
}
