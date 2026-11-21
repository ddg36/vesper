const { html } = globalThis;
const { useRef } = globalThis.preactHooks;
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.js';

export function Table({ className = '', children }) {
  const ref = useRef(null);
  useWheelHorizontalScroll(ref);
  return html`<div ref=${ref} class="au-table-wrap"><table class=${['au-table', className].filter(Boolean).join(' ')}>${children}</table></div>`;
}

export function TableCaption({ children }) { return html`<caption class="au-table-caption">${children}</caption>`; }
export function TableHeader({ children }) { return html`<thead class="au-table-header">${children}</thead>`; }
export function TableBody({ children }) { return html`<tbody class="au-table-body">${children}</tbody>`; }
export function TableFooter({ children }) { return html`<tfoot class="au-table-footer">${children}</tfoot>`; }
export function TableRow({ selected, className = '', children }) {
  return html`<tr class=${['au-table-row', selected && 'is-selected', className].filter(Boolean).join(' ')}>${children}</tr>`;
}
export function TableHead({ className = '', children }) { return html`<th class=${['au-table-head', className].filter(Boolean).join(' ')}>${children}</th>`; }
export function TableCell({ className = '', children }) { return html`<td class=${['au-table-cell', className].filter(Boolean).join(' ')}>${children}</td>`; }


const INVOICES = [
  { id: 'INV001', status: 'Pagada', method: 'Tarjeta de crédito', amount: '$250,00' },
  { id: 'INV002', status: 'Pendiente', method: 'PayPal', amount: '$150,00' },
  { id: 'INV003', status: 'Sin pagar', method: 'Transferencia', amount: '$350,00' },
];

export function Demo() {
  return html`
    <${Table}>
      <${TableCaption}>Facturas recientes.<//>
      <${TableHeader}>
        <${TableRow}>
          <${TableHead}>Factura<//>
          <${TableHead}>Estado<//>
          <${TableHead}>Método<//>
          <${TableHead} className="au-table-cell-right">Monto<//>
        <//>
      <//>
      <${TableBody}>
        ${INVOICES.map(inv => html`
          <${TableRow} key=${inv.id}>
            <${TableCell}>${inv.id}<//>
            <${TableCell}>${inv.status}<//>
            <${TableCell}>${inv.method}<//>
            <${TableCell} className="au-table-cell-right">${inv.amount}<//>
          <//>
        `)}
      <//>
      <${TableFooter}>
        <${TableRow}>
          <${TableCell} className="au-table-cell-bold">Total<//>
          <${TableCell}><//>
          <${TableCell}><//>
          <${TableCell} className="au-table-cell-right au-table-cell-bold">$750,00<//>
        <//>
      <//>
    <//>
  `;
}
