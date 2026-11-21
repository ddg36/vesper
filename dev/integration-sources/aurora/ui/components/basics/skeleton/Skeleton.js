const { html } = globalThis;

export function Skeleton({ className = '', style }) {
  return html`<div class=${['au-skeleton', className].filter(Boolean).join(' ')} style=${style}></div>`;
}


export function Demo() {
  return html`
    <div class="flex items-center gap-3">
      <${Skeleton} className="au-skeleton-avatar" />
      <div class="flex flex-col gap-2">
        <${Skeleton} style="width:180px;height:12px;" />
        <${Skeleton} style="width:130px;height:12px;" />
      </div>
    </div>
  `;
}
