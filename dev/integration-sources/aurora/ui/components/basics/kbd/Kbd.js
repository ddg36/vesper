const { html } = globalThis;

export function Kbd({ className = '', children }) {
  return html`<kbd class=${['au-kbd', className].filter(Boolean).join(' ')}>${children}</kbd>`;
}

export function KbdGroup({ className = '', children }) {
  return html`<span class=${['au-kbd-group', className].filter(Boolean).join(' ')}>${children}</span>`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-4">
      <div class="flex items-center gap-2">
        <${Kbd}>⌘<//>
        <${Kbd}>K<//>
        <span style="color:var(--aurora-text-dim);font-size:12.5px;">Abrir paleta de comandos<//>
      </div>
      <div class="flex items-center gap-2">
        <${KbdGroup}>
          <${Kbd}>Ctrl<//>
          <${Kbd}>Shift<//>
          <${Kbd}>P<//>
        <//>
        <span style="color:var(--aurora-text-dim);font-size:12.5px;">Comandos<//>
      </div>
    </div>
  `;
}
