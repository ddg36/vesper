const { html } = globalThis;

export function TypographyH1({ children }) { return html`<h1 class="au-typo-h1">${children}</h1>`; }
export function TypographyH2({ children }) { return html`<h2 class="au-typo-h2">${children}</h2>`; }
export function TypographyH3({ children }) { return html`<h3 class="au-typo-h3">${children}</h3>`; }
export function TypographyH4({ children }) { return html`<h4 class="au-typo-h4">${children}</h4>`; }
export function TypographyP({ children }) { return html`<p class="au-typo-p">${children}</p>`; }
export function TypographyBlockquote({ children }) { return html`<blockquote class="au-typo-blockquote">${children}</blockquote>`; }
export function TypographyList({ children }) { return html`<ul class="au-typo-list">${children}</ul>`; }
export function TypographyInlineCode({ children }) { return html`<code class="au-typo-code">${children}</code>`; }
export function TypographyLead({ children }) { return html`<p class="au-typo-lead">${children}</p>`; }
export function TypographyLarge({ children }) { return html`<div class="au-typo-large">${children}</div>`; }
export function TypographySmall({ children }) { return html`<small class="au-typo-small">${children}</small>`; }
export function TypographyMuted({ children }) { return html`<p class="au-typo-muted">${children}</p>`; }


export function Demo() {
  return html`
    <div class="flex flex-col gap-4" style="max-width:480px;">
      <${TypographyH1}>Aurora, en orden<//>
      <${TypographyLead}>Una librería de componentes real, construida desde cero, sin depender del código viejo.<//>
      <${TypographyH2}>Introducción<//>
      <${TypographyP}>El proyecto arrancó como una limpieza de <${TypographyInlineCode}>ui/components/<//> y terminó siendo un sistema completo, componente por componente.<//>
      <${TypographyBlockquote}>"No inventado, código real" -- la regla de toda la sesión.<//>
      <${TypographyH3}>Lista de componentes<//>
      <${TypographyList}>
        <li>Reusar lo que ya existe en Aurora, si aplica.<//>
        <li>Si no, construir de cero, sin importar código viejo.<//>
        <li>Verificar siempre en vivo, vía CDP.<//>
      <//>
      <${TypographyH4}>Detalle técnico<//>
      <${TypographyLarge}>Preact + htm, sin bundler.<//>
      <${TypographySmall}>Actualizado recién.<//>
      <${TypographyMuted}>Fin de la lista de componentes básicos.<//>
    </div>
  `;
}
