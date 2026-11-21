const html = (...args) => globalThis.html(...args);

// Compuesto, no un primitivo nuevo -- mismo criterio que el resto de la
// migración: Card/CardHeader/CardContent + ItemMedia + Badge de basics/,
// combinados acá para el layout de "página de herramienta" (header con
// ícono+título+descripción, secciones en cards, tira de métricas) que
// reusan ~10 módulos viejos (Detective de tokens, Stats, Toolkit, Chain,
// Aurora, Productividad, Stylecatalog...). Reemplaza a ui/components/
// ToolShell.js -- misma API de props para que el swap en cada módulo sea
// solo cambiar el import.
import { ItemMedia } from '../../basics/item/Item.js';
import { Badge } from '../../basics/badge/Badge.js';
import { Card, CardHeader, CardTitle, CardDescription, CardAction, CardContent } from '../../basics/card/Card.js';
import { Icon } from '../../basics/_shared/Icon.js';

export function ToolPage({ children, className = '', wide = false }) {
  return html`<div class=${['flex flex-col gap-6 w-full mx-auto px-6 py-10', wide ? 'max-w-[1200px]' : 'max-w-[900px]', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function ToolHeader({ icon, eyebrow, title, description, actions, className = '' }) {
  return html`
    <div class=${['flex items-center justify-between gap-3 flex-wrap', className].filter(Boolean).join(' ')}>
      <div class="flex items-center gap-3">
        ${icon && html`<${ItemMedia} icon=${icon} className="w-[34px] h-[34px]" />`}
        <div>
          ${eyebrow && html`<span class="text-[10px] uppercase tracking-wide" style="color:var(--aurora-text-dim);">${eyebrow}<//>`}
          <h1 class="text-lg font-semibold m-0" style="color:var(--aurora-text);">${title}<//>
          ${description && html`<p class="text-xs m-0 mt-0.5" style="color:var(--aurora-text-dim);">${description}<//>`}
        </div>
      </div>
      ${actions && html`<div class="flex items-center gap-2">${actions}<//>`}
    </div>
  `;
}

export function ToolSection({ title, description, meta, children, className = '', flush = false }) {
  return html`
    <${Card} size="sm" className=${className}>
      ${(title || description || meta) && html`
        <${CardHeader}>
          ${title && html`<${CardTitle}>${title}<//>`}
          ${description && html`<${CardDescription}>${description}<//>`}
          ${meta && html`<${CardAction}><${Badge} variant="outline">${meta}<//><//>`}
        <//>
      `}
      <${CardContent} className=${flush ? 'au-card-content-edge flex flex-col' : ''}>${children}<//>
    <//>
  `;
}

export function MetricStrip({ children, className = '' }) {
  return html`<div class=${['flex flex-wrap gap-2', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function Metric({ icon, label, value, detail, accent = false }) {
  return html`
    <div class="flex items-center gap-2 px-3 py-2 flex-1 min-w-[120px]" style=${`border:1px solid var(--aurora-border);border-radius:var(--aurora-radius-sm);background:${accent ? 'color-mix(in srgb, var(--aurora-accent) 7%, var(--aurora-surface))' : 'var(--aurora-surface-1)'};`}>
      ${icon && html`<span style=${accent ? 'color:var(--aurora-accent);' : 'color:var(--aurora-text-dim);'}><${Icon} name=${icon} size=${15} /></span>`}
      <div class="flex flex-col leading-tight">
        <strong class="text-[13px]" style=${`color:${accent ? 'var(--aurora-accent)' : 'var(--aurora-text)'};`}>${value ?? '—'}<//>
        <span class="text-[10px]" style="color:var(--aurora-text-dim);">${label}<//>
      </div>
      ${detail && html`<small class="ml-auto text-[10px]" style="color:var(--aurora-text-dim);">${detail}<//>`}
    </div>
  `;
}
