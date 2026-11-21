const { html } = globalThis;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

export function Item({ variant = 'default', className = '', children }) {
  const cls = ['au-item', variant === 'outline' && 'au-item-outline', className].filter(Boolean).join(' ');
  return html`<div class=${cls}>${children}</div>`;
}

export function ItemMedia({ icon, className = '', style }) {
  return html`<div class=${['au-item-media', className].filter(Boolean).join(' ')} style=${style}>${icon && html`<${Icon} name=${icon} size=${16} />`}</div>`;
}

export function ItemContent({ children }) { return html`<div class="au-item-content">${children}</div>`; }
export function ItemTitle({ children }) { return html`<div class="au-item-title">${children}</div>`; }
export function ItemDescription({ children }) { return html`<div class="au-item-description">${children}</div>`; }
export function ItemActions({ children }) { return html`<div class="au-item-actions">${children}</div>`; }


import { Button } from '/ui/components/basics/button/Button.js';
import { Avatar, AvatarFallback } from '/ui/components/basics/avatar/Avatar.js';

export function Demo() {
  return html`
    <div class="flex flex-col gap-2" style="max-width:340px;">
      <${Item} variant="outline">
        <${ItemMedia} icon="bookmark" />
        <${ItemContent}>
          <${ItemTitle}>Actualización de Aurora v2.6<//>
          <${ItemDescription}>Nuevos componentes de UI Studio.<//>
        <//>
        <${ItemActions}>
          <${Button} variant="ghost" size="sm">Ver<//>
        <//>
      <//>
      <${Item} variant="outline">
        <${Avatar}><${AvatarFallback}>DM<//><//>
        <${ItemContent}>
          <${ItemTitle}>Deml<//>
          <${ItemDescription}>Última conexión hace 2 minutos.<//>
        <//>
      <//>
    </div>
  `;
}
