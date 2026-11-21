const { html } = globalThis;
const { useState } = globalThis.preactHooks;

export function Switch({ checked, defaultChecked = false, onCheckedChange, disabled, id, className = '' }) {
  const [internal, setInternal] = useState(defaultChecked);
  const controlled = checked !== undefined;
  const value = controlled ? checked : internal;

  function handleChange(e) {
    const next = e.currentTarget.checked;
    if (!controlled) setInternal(next);
    onCheckedChange?.(next);
  }

  return html`
    <span class=${['au-switch', className].filter(Boolean).join(' ')}>
      <input type="checkbox" id=${id} checked=${!!value} disabled=${disabled} onChange=${handleChange} />
      <span class="au-switch-track"><span class="au-switch-thumb"></span></span>
    </span>
  `;
}


export function Demo() {
  const [notif, setNotif] = useState(true);
  return html`
    <div class="flex flex-col gap-4">
      <label class="au-switch-row">
        <${Switch} checked=${notif} onCheckedChange=${setNotif} id="au-switch-demo-1" />
        <span>Notificaciones<//>
      </label>
      <label class="au-switch-row">
        <${Switch} disabled />
        <span style="color:var(--aurora-text-muted);">Deshabilitado<//>
      </label>
      <label class="au-switch-row">
        <${Switch} disabled checked=${true} />
        <span style="color:var(--aurora-text-muted);">Deshabilitado, activo<//>
      </label>
    </div>
  `;
}
