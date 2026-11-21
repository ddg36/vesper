const { html } = globalThis;

export function Separator({ orientation = 'horizontal', decorative = true, className = '' }) {
  const cls = ['au-separator', orientation === 'vertical' && 'au-separator-vertical', className].filter(Boolean).join(' ');
  return html`<div class=${cls} role=${decorative ? 'none' : 'separator'} aria-orientation=${decorative ? undefined : orientation}></div>`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-6" style="max-width:320px;">
      <div>
        <div style="font-size:13px;font-weight:600;color:var(--aurora-text);">Aurora<//>
        <p style="margin:2px 0 0;font-size:12px;color:var(--aurora-text-dim);">Un asistente local-first.<//>
      </div>
      <${Separator} />
      <div class="flex items-center gap-3" style="height:20px;">
        <span style="font-size:12.5px;color:var(--aurora-text);">Blog<//>
        <${Separator} orientation="vertical" />
        <span style="font-size:12.5px;color:var(--aurora-text);">Docs<//>
        <${Separator} orientation="vertical" />
        <span style="font-size:12.5px;color:var(--aurora-text);">Source<//>
      </div>
    </div>
  `;
}
