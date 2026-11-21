import { h } from 'preact';
import { useRef } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.tsx';
import { DropdownMenu } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import './breadcrumb.css';

export function Breadcrumb({ children }) {
  return <nav aria-label="breadcrumb">{children}</nav>;
}

export function BreadcrumbList({ children }) {
  const ref = useRef(null);
  useWheelHorizontalScroll(ref);
  return <ol ref={ref} class="vesper-breadcrumb-list">{children}</ol>;
}

export function BreadcrumbItem({ children }) {
  return <li class="vesper-breadcrumb-item">{children}</li>;
}

export function BreadcrumbLink({ href = '#', onClick, children }) {
  return <a class="vesper-breadcrumb-link" href={href} onClick={onClick}>{children}</a>;
}

export function BreadcrumbPage({ children }) {
  return <span class="vesper-breadcrumb-page" role="link" aria-disabled="true" aria-current="page" tabIndex="0">{children}</span>;
}

export function BreadcrumbSeparator({ children }) {
  return <li class="vesper-breadcrumb-separator" role="presentation" aria-hidden="true">
      {children || <Icon name="chevronRight" size={13}  />}
    </li>
  ;
}

// Goes INSIDE a BreadcrumbItem (which already provides the <li>) -- that's why
// this is a span, not an li. If placed loose as its own <li> it's mis-nested.
//
// Purely presentational -- the collapsed-items dropdown is built
// by composing DropdownMenu around it, not inside here (see Demo). Same
// pattern as shadcn/ui: BreadcrumbEllipsis is just the "…" glyph.
export function BreadcrumbEllipsis() {
  return <span class="vesper-breadcrumb-ellipsis" role="presentation" aria-hidden="true">…</span>;
}
