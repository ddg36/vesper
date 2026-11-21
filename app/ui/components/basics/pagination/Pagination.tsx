import { h } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './pagination.css';

export function Pagination({ className = '', children }) {
  return <nav class={['vesper-pagination', className].filter(Boolean).join(' ')} aria-label="Pagination">{children}</nav>;
}

export function PaginationContent({ children }) {
  return <ul class="vesper-pagination-content">{children}</ul>;
}

export function PaginationItem({ children }) {
  return <li>{children}</li>;
}

export function PaginationLink({ active, disabled, onClick, children }) {
  const cls = ['vesper-pagination-link', active && 'is-active'].filter(Boolean).join(' ');
  return <button type="button" class={cls} onClick={onClick} disabled={disabled} aria-current={active ? 'page' : undefined}>{children}</button>;
}

export function PaginationPrevious({ onClick, disabled }) {
  return <button type="button" class="vesper-pagination-link vesper-pagination-nav" onClick={onClick} disabled={disabled} aria-label="Previous">
      <Icon name="chevronLeft" size={14}  /> Previous
    </button>;
}

export function PaginationNext({ onClick, disabled }) {
  return <button type="button" class="vesper-pagination-link vesper-pagination-nav" onClick={onClick} disabled={disabled} aria-label="Next">
      Next <Icon name="chevronRight" size={14}  />
    </button>;
}

export function PaginationEllipsis() {
  return <span class="vesper-pagination-ellipsis">⋯</span>;
}
