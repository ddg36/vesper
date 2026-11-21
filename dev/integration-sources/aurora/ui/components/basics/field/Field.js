const { html } = globalThis;

// Base chica -- lo que Checkbox necesita hoy (fila control+texto, con
// ganchos de estado invalid/disabled vía data-attrs para CSS). Cuando le
// toque el turno a "Field" en la lista completa, esto se extiende acá
// mismo (FieldSet, FieldGroup, FieldError, etc), no se duplica.
export function Field({ orientation = 'horizontal', invalid, disabled, className = '', children }) {
  const cls = ['au-field', orientation === 'vertical' && 'au-field-vertical', className].filter(Boolean).join(' ');
  return html`<div class=${cls} data-invalid=${invalid || undefined} data-disabled=${disabled || undefined}>${children}</div>`;
}

export function FieldLabel({ htmlFor, className = '', children }) {
  return html`<label class=${['au-field-label', className].filter(Boolean).join(' ')} for=${htmlFor}>${children}</label>`;
}

export function FieldContent({ className = '', children }) {
  return html`<div class=${['au-field-content', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function FieldDescription({ className = '', children }) {
  return html`<p class=${['au-field-description', className].filter(Boolean).join(' ')}>${children}</p>`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-4" style="max-width:360px;">
      <${Field}>
        <input type="checkbox" id="au-field-demo-cb" style="margin-top:3px;" />
        <${FieldContent}>
          <${FieldLabel} htmlFor="au-field-demo-cb">Suscribirme al newsletter<//>
          <${FieldDescription}>Un email por semana, nada de spam.<//>
        <//>
      <//>
    </div>
  `;
}
