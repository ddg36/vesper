const { html } = globalThis;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

export function Pagination({ className = '', children }) {
  return html`<nav class=${['au-pagination', className].filter(Boolean).join(' ')} aria-label="Paginación">${children}</nav>`;
}

export function PaginationContent({ children }) {
  return html`<ul class="au-pagination-content">${children}</ul>`;
}

export function PaginationItem({ children }) {
  return html`<li>${children}</li>`;
}

export function PaginationLink({ active, disabled, onClick, children }) {
  const cls = ['au-pagination-link', active && 'is-active'].filter(Boolean).join(' ');
  return html`<button type="button" class=${cls} onClick=${onClick} disabled=${disabled} aria-current=${active ? 'page' : undefined}>${children}</button>`;
}

export function PaginationPrevious({ onClick, disabled }) {
  return html`
    <button type="button" class="au-pagination-link au-pagination-nav" onClick=${onClick} disabled=${disabled} aria-label="Anterior">
      <${Icon} name="chevronLeft" size=${14} /> Anterior
    </button>
  `;
}

export function PaginationNext({ onClick, disabled }) {
  return html`
    <button type="button" class="au-pagination-link au-pagination-nav" onClick=${onClick} disabled=${disabled} aria-label="Siguiente">
      Siguiente <${Icon} name="chevronRight" size=${14} />
    </button>
  `;
}

export function PaginationEllipsis() {
  return html`<span class="au-pagination-ellipsis">⋯</span>`;
}


const { useState } = globalThis.preactHooks;

function buildPages(current, total) {
  const pages = new Set([1, total, current, current - 1, current + 1]);
  return [...pages].filter(p => p >= 1 && p <= total).sort((a, b) => a - b);
}

export function Demo() {
  const [page, setPage] = useState(4);
  const total = 10;
  const pages = buildPages(page, total);

  return html`
    <${Pagination}>
      <${PaginationContent}>
        <${PaginationItem}>
          <${PaginationPrevious} onClick=${() => setPage(p => Math.max(1, p - 1))} disabled=${page === 1} />
        <//>
        ${pages.map((p, i) => html`
          ${i > 0 && p - pages[i - 1] > 1 && html`<${PaginationItem} key=${'gap-' + p}><${PaginationEllipsis} /><//>`}
          <${PaginationItem} key=${p}>
            <${PaginationLink} active=${p === page} onClick=${() => setPage(p)}>${p}<//>
          <//>
        `)}
        <${PaginationItem}>
          <${PaginationNext} onClick=${() => setPage(p => Math.min(total, p + 1))} disabled=${page === total} />
        <//>
      <//>
    <//>
  `;
}
