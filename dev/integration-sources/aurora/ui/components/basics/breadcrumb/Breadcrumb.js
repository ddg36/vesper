const { html } = globalThis;
const { useRef } = globalThis.preactHooks;
import { Icon } from '/ui/components/basics/_shared/Icon.js';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.js';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '/ui/components/basics/dropdown-menu/DropdownMenu.js';

export function Breadcrumb({ children }) {
  return html`<nav aria-label="breadcrumb">${children}</nav>`;
}

export function BreadcrumbList({ children }) {
  const ref = useRef(null);
  useWheelHorizontalScroll(ref);
  return html`<ol ref=${ref} class="au-breadcrumb-list">${children}</ol>`;
}

export function BreadcrumbItem({ children }) {
  return html`<li class="au-breadcrumb-item">${children}</li>`;
}

export function BreadcrumbLink({ href = '#', onClick, children }) {
  return html`<a class="au-breadcrumb-link" href=${href} onClick=${onClick}>${children}</a>`;
}

export function BreadcrumbPage({ children }) {
  return html`<span class="au-breadcrumb-page" role="link" aria-disabled="true" aria-current="page" tabIndex="0">${children}</span>`;
}

export function BreadcrumbSeparator({ children }) {
  return html`
    <li class="au-breadcrumb-separator" role="presentation" aria-hidden="true">
      ${children || html`<${Icon} name="chevronRight" size=${13} />`}
    </li>
  `;
}

// Va DENTRO de un BreadcrumbItem (que ya pone el <li>) -- por eso esto es
// span, no li. Si va suelta como <li> propia queda mal anidada.
//
// Puramente presentacional -- el dropdown de items colapsados se arma
// componiendo DropdownMenu alrededor, no acá adentro (ver Demo). Mismo
// patrón que shadcn/ui: BreadcrumbEllipsis es sólo el glifo "…".
export function BreadcrumbEllipsis() {
  return html`<span class="au-breadcrumb-ellipsis" role="presentation" aria-hidden="true">…</span>`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-4">
      <${Breadcrumb}>
        <${BreadcrumbList}>
          <${BreadcrumbItem}>
            <${BreadcrumbLink} href="#" onClick=${e => e.preventDefault()}>Inicio<//>
          <//>
          <${BreadcrumbSeparator} />
          <${BreadcrumbItem}>
            <${DropdownMenu}>
              <${DropdownMenuTrigger}>
                <${BreadcrumbEllipsis} />
              <//>
              <${DropdownMenuContent} align="start">
                <${DropdownMenuItem} onClick=${() => {}}>Documentación<//>
                <${DropdownMenuItem} onClick=${() => {}}>Temas<//>
                <${DropdownMenuItem} onClick=${() => {}}>GitHub<//>
              <//>
            <//>
          <//>
          <${BreadcrumbSeparator} />
          <${BreadcrumbItem}>
            <${BreadcrumbLink} href="#" onClick=${e => e.preventDefault()}>Componentes<//>
          <//>
          <${BreadcrumbSeparator} />
          <${BreadcrumbItem}>
            <${BreadcrumbPage}>Breadcrumb<//>
          <//>
        <//>
      <//>
      <${Breadcrumb}>
        <${BreadcrumbList}>
          <${BreadcrumbItem}>
            <${BreadcrumbLink} href="#" onClick=${e => e.preventDefault()}>Inicio<//>
          <//>
          <${BreadcrumbSeparator}>•<//>
          <${BreadcrumbItem}>
            <${BreadcrumbLink} href="#" onClick=${e => e.preventDefault()}>Componentes<//>
          <//>
          <${BreadcrumbSeparator}>•<//>
          <${BreadcrumbItem}>
            <${BreadcrumbPage}>Breadcrumb<//>
          <//>
        <//>
      <//>
    </div>
  `;
}
