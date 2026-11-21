const { html } = globalThis;

export function Spinner({ size = 16, className = '' }) {
  return html`
    <svg class=${['au-spinner', className].filter(Boolean).join(' ')} width=${size} height=${size} viewBox="0 0 24 24" fill="none" role="status" aria-label="Cargando">
      <circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2.5" opacity="0.2" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" />
    </svg>
  `;
}


export function Demo() {
  return html`
    <div class="flex items-center gap-4" style="color:var(--aurora-accent);">
      <${Spinner} size=${14} />
      <${Spinner} size=${20} />
      <${Spinner} size=${28} />
      <span class="au-spinner-demo-row">
        <${Spinner} size=${14} />
        <span style="color:var(--aurora-text);font-size:13px;">Cargando...<//>
      </span>
    </div>
  `;
}
