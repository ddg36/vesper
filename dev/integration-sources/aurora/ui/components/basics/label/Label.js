const { html } = globalThis;

export function Label({ htmlFor, className = '', children }) {
  return html`<label class=${['au-label', className].filter(Boolean).join(' ')} for=${htmlFor}>${children}</label>`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-2" style="max-width:260px;">
      <${Label} htmlFor="au-label-demo-input">Nombre de usuario<//>
      <input id="au-label-demo-input" type="text" placeholder="deml" class="au-label-demo-input" />
    </div>
  `;
}
