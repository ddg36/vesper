import { Table, TableCaption, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell } from './Table.tsx';

const INVOICES = [
  { id: 'INV001', status: 'Paid', method: 'Credit card', amount: '$250.00' },
  { id: 'INV002', status: 'Pending', method: 'PayPal', amount: '$150.00' },
  { id: 'INV003', status: 'Unpaid', method: 'Bank transfer', amount: '$350.00' },
];

export function Demo() {
  return <Table>
      <TableCaption>Recent invoices.</TableCaption>
      <TableHeader>
        <TableRow>
          <TableHead>Invoice</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Method</TableHead>
          <TableHead className="vesper-table-cell-right">Amount</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {INVOICES.map(inv => (
          <TableRow key={inv.id}>
            <TableCell>{inv.id}</TableCell>
            <TableCell>{inv.status}</TableCell>
            <TableCell>{inv.method}</TableCell>
            <TableCell className="vesper-table-cell-right">{inv.amount}</TableCell>
          </TableRow>
        ))}
      </TableBody>
      <TableFooter>
        <TableRow>
          <TableCell className="vesper-table-cell-bold">Total</TableCell>
          <TableCell></TableCell>
          <TableCell></TableCell>
          <TableCell className="vesper-table-cell-right vesper-table-cell-bold">$750.00</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  ;
}
