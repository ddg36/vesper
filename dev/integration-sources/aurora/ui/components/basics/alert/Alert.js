const { html } = globalThis;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// Mismos tonos que Status.js (ok/warn/err) -- misma convención en toda Aurora.
export function Alert({ tone = 'ok', icon, onDismiss, className = '', children }) {
  const cls = ['au-alert', `au-alert-${tone}`, className].filter(Boolean).join(' ');
  return html`
    <div class=${cls} role="alert">
      ${icon && html`<${Icon} class="au-alert-icon" name=${icon} size=${16} />`}
      <div class="au-alert-body">${children}</div>
      ${onDismiss && html`
        <button type="button" class="au-alert-dismiss" onClick=${onDismiss} title="Cerrar" aria-label="Cerrar">
          <${Icon} name="close" size=${14} />
        </button>
      `}
    </div>
  `;
}

export function AlertTitle({ children }) {
  return html`<div class="au-alert-title">${children}</div>`;
}

export function AlertDescription({ children }) {
  return html`<div class="au-alert-description">${children}</div>`;
}

const { useState } = globalThis.preactHooks;

const DEMO_ALERTS = [
  { id: 'ok', tone: 'ok', icon: 'check', title: 'Cambios guardados', desc: 'Se guardaron los cambios correctamente.' },
  { id: 'warn', tone: 'warn', icon: 'warning', title: 'Espacio en disco bajo', desc: 'Quedan menos de 500MB disponibles.' },
  { id: 'err', tone: 'err', icon: 'close', title: 'Error al conectar', desc: 'No se pudo conectar con el servidor. Reintentá en unos segundos.' },
];

export function Demo() {
  const [dismissed, setDismissed] = useState(() => new Set());
  const [replayKey, setReplayKey] = useState(0);

  // Cada alert se cierra solo (dismiss real, no un toggle global). `key`
  // por alert fuerza remount al reaparecer, así el fadeIn corre de nuevo.
  function dismiss(id) {
    setDismissed(prev => new Set(prev).add(id));
  }
  function resetAll() {
    setDismissed(new Set());
    setReplayKey(k => k + 1);
  }

  const anyVisible = dismissed.size < DEMO_ALERTS.length;

  return html`
    <div class="flex flex-col gap-3">
      <button type="button" onClick=${resetAll} class="au-alert-demo-replay" disabled=${anyVisible && dismissed.size === 0}>
        ↻ Mostrar todos
      </button>
      <div class="flex flex-col gap-3">
        ${DEMO_ALERTS.filter(a => !dismissed.has(a.id)).map(a => html`
          <${Alert} key=${`${a.id}-${replayKey}`} tone=${a.tone} icon=${a.icon} onDismiss=${() => dismiss(a.id)}>
            <${AlertTitle}>${a.title}<//>
            <${AlertDescription}>${a.desc}<//>
          <//>
        `)}
        ${!anyVisible && html`<p class="au-alert-demo-empty">Todo cerrado -- tocá "Mostrar todos" para verlos de nuevo.</p>`}
      </div>
    </div>
  `;
}
