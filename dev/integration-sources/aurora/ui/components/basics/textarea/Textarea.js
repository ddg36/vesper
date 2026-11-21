const { html } = globalThis;

export function Textarea({ invalid, className = '', ...rest }) {
  const cls = ['au-textarea', className].filter(Boolean).join(' ');
  return html`<textarea class=${cls} aria-invalid=${invalid ? 'true' : undefined} ...${rest}></textarea>`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-3" style="max-width:320px;">
      <${Textarea} placeholder="Escribí tu mensaje..." rows="4" />
      <${Textarea} placeholder="Deshabilitado" rows="2" disabled />
    </div>
  `;
}
