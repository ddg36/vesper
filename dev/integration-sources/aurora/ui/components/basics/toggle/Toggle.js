const { html } = globalThis;
const { useState } = globalThis.preactHooks;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

export function Toggle({ pressed, defaultPressed = false, onPressedChange, disabled, size = 'default', variant = 'default', className = '', children }) {
  const [internal, setInternal] = useState(defaultPressed);
  const controlled = pressed !== undefined;
  const value = controlled ? pressed : internal;

  function toggle() {
    if (disabled) return;
    const next = !value;
    if (!controlled) setInternal(next);
    onPressedChange?.(next);
  }

  const cls = [
    'au-toggle',
    size !== 'default' && `au-toggle-${size}`,
    variant !== 'default' && `au-toggle-${variant}`,
    value && 'is-pressed',
    className,
  ].filter(Boolean).join(' ');

  return html`
    <button type="button" class=${cls} onClick=${toggle} disabled=${disabled} aria-pressed=${value ? 'true' : 'false'}>
      ${children}
    </button>
  `;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-4">
      <div class="flex items-center gap-2">
        <${Toggle} defaultPressed>
          <${Icon} name="bookmark" size=${15} />
        <//>
        <${Toggle}>
          <${Icon} name="check" size=${15} />
          Marcar
        <//>
      </div>
      <div class="flex items-center gap-2">
        <${Toggle} variant="outline">Outline<//>
        <${Toggle} size="sm">Small<//>
        <${Toggle} size="lg">Large<//>
        <${Toggle} disabled>Disabled<//>
      </div>
    </div>
  `;
}
