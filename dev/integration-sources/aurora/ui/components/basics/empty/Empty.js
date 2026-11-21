const { html } = globalThis;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

export function Empty({ className = '', children }) { return html`<div class=${['au-empty', className].filter(Boolean).join(' ')}>${children}</div>`; }
export function EmptyHeader({ children }) { return html`<div class="au-empty-header">${children}</div>`; }
export function EmptyMedia({ icon, className = '' }) {
  return html`<div class=${['au-empty-media', className].filter(Boolean).join(' ')}>${icon && html`<${Icon} name=${icon} size=${22} />`}</div>`;
}
export function EmptyTitle({ children }) { return html`<h3 class="au-empty-title">${children}</h3>`; }
export function EmptyDescription({ children }) { return html`<p class="au-empty-description">${children}</p>`; }
export function EmptyContent({ children }) { return html`<div class="au-empty-content">${children}</div>`; }


import { Button } from '/ui/components/basics/button/Button.js';

export function Demo() {
  return html`
    <${Empty}>
      <${EmptyHeader}>
        <${EmptyMedia} icon="bookmark" />
        <${EmptyTitle}>Sin guardados todavía<//>
        <${EmptyDescription}>Los elementos que guardes van a aparecer acá.<//>
      <//>
      <${EmptyContent}>
        <${Button} variant="outline" size="sm">Explorar<//>
      <//>
    <//>
  `;
}
