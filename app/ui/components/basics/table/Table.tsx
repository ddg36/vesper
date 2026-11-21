import { h } from 'preact';
import { useRef } from 'preact/hooks';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.tsx';
import './table.css';

export function Table({ className = '', children }) {
  const ref = useRef(null);
  useWheelHorizontalScroll(ref);
  return <div ref={ref} class="vesper-table-wrap"><table class={['vesper-table', className].filter(Boolean).join(' ')}>{children}</table></div>;
}

export function TableCaption({ children }) { return <caption class="vesper-table-caption">{children}</caption>; }

export function TableHeader({ children }) { return <thead class="vesper-table-header">{children}</thead>; }

export function TableBody({ children }) { return <tbody class="vesper-table-body">{children}</tbody>; }

export function TableFooter({ children }) { return <tfoot class="vesper-table-footer">{children}</tfoot>; }

export function TableRow({ selected, className = '', children }) {
  return <tr class={['vesper-table-row', selected && 'is-selected', className].filter(Boolean).join(' ')}>{children}</tr>;
}

export function TableHead({ className = '', children }) { return <th class={['vesper-table-head', className].filter(Boolean).join(' ')}>{children}</th>; }

export function TableCell({ className = '', children }) { return <td class={['vesper-table-cell', className].filter(Boolean).join(' ')}>{children}</td>; }
