const { html } = globalThis;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// Implementación propia e independiente -- ya no envuelve el Button viejo
// de ui/components/Button.js (ese código se va). Mismas clases CSS que ya
// viven en button.css (au-button, au-button-primary, etc), pensadas acá
// mismo en basics/, no importadas de afuera.
export function Button({ type = 'button', onClick, variant, size, active, disabled, title, icon, iconOnly, children, className = '', ...rest }) {
  if (iconOnly) {
    const cls = [
      'au-button au-button-icon au-icon-button-size',
      variant && `au-button-${variant}`,
      active && 'fx-active',
      disabled && 'opacity-40 cursor-not-allowed pointer-events-none',
      className,
    ].filter(Boolean).join(' ');
    return html`
      <button type=${type} class=${cls} onClick=${onClick} disabled=${disabled} title=${title} aria-pressed=${active == null ? undefined : String(Boolean(active))} ...${rest}>
        ${icon ? html`<${Icon} name=${icon} size=${16} />` : children}
      </button>
    `;
  }

  const cls = [
    'au-button',
    variant && `au-button-${variant}`,
    size && `au-button-${size}`,
    !variant && !active && 'fx-hover',
    active && 'fx-active',
    disabled && 'opacity-40 cursor-not-allowed pointer-events-none',
    className,
  ].filter(Boolean).join(' ');

  return html`
    <button type=${type} class=${cls} onClick=${onClick} disabled=${disabled} title=${title} aria-pressed=${active == null ? undefined : String(Boolean(active))} ...${rest}>
      ${icon && html`<${Icon} name=${icon} size=${16} />`}
      ${children}
    </button>
  `;
}


export function Demo() {
  const { useState } = globalThis.preactHooks;
  const [pressed, setPressed] = useState(false);
  const [mode, setMode] = useState('grid');

  return html`
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center gap-2">
        <${Button} active=${pressed} onClick=${() => setPressed(p => !p)} icon=${pressed ? 'check' : undefined}>
          ${pressed ? 'Activado' : 'Tocá para activar'}
        <//>
      </div>
      <div class="flex flex-wrap items-center gap-1">
        <${Button} size="sm" active=${mode === 'grid'} onClick=${() => setMode('grid')}>Grilla<//>
        <${Button} size="sm" active=${mode === 'list'} onClick=${() => setMode('list')}>Lista<//>
        <${Button} size="sm" active=${mode === 'map'} onClick=${() => setMode('map')}>Mapa<//>
      </div>
      <div style="padding:10px 12px;border:1px dashed var(--aurora-border);border-radius:var(--aurora-radius-sm);color:var(--aurora-text-dim);font-size:12.5px;">
        Vista actual: <strong style="color:var(--aurora-accent)">${mode === 'grid' ? '▦ Grilla' : mode === 'list' ? '☰ Lista' : '📍 Mapa'}</strong>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <${Button}>Default<//>
        <${Button} variant="primary">Primary<//>
        <${Button} variant="secondary">Secondary<//>
        <${Button} variant="outline">Outline<//>
        <${Button} variant="ghost">Ghost<//>
        <${Button} variant="danger">Danger<//>
        <${Button} variant="link">Link<//>
        <${Button} disabled>Disabled<//>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <${Button} size="xs">Xs<//>
        <${Button} size="sm">Small<//>
        <${Button}>Default size<//>
        <${Button} size="lg">Large<//>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <${Button} icon="check">Con ícono<//>
        <${Button} iconOnly icon="check" title="Solo ícono" />
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <${Button} variant="aurora">Aurora<//>
        <${Button} variant="aurora" size="lg">Empezar ahora<//>
      </div>
    </div>
  `;
}
