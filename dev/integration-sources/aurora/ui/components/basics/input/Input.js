const { html } = globalThis;

export function Input({ type = 'text', invalid, className = '', ...rest }) {
  const cls = ['au-input', className].filter(Boolean).join(' ');
  return html`<input type=${type} class=${cls} aria-invalid=${invalid ? 'true' : undefined} ...${rest} />`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-3" style="max-width:280px;">
      <${Input} placeholder="Email" type="email" />
      <${Input} placeholder="Contraseña" type="password" />
      <${Input} placeholder="Deshabilitado" disabled />
      <${Input} placeholder="Inválido" invalid />
    </div>
  `;
}
