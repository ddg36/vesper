import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './Table.tsx';
import { type BasicMeta, listOf } from '/ui/components/basics/_shared/meta.ts';

export const meta: BasicMeta = {
  props: { columns: 'Name, Role', rows: 'Ada, Engineer; Linus, Maintainer' },
  fields: [{ key: 'columns', kind: 'text' }, { key: 'rows', kind: 'text' }],
  render: p => (
    <Table>
      <TableHeader><TableRow>{listOf(p.columns).map(c => <TableHead key={c}>{c}</TableHead>)}</TableRow></TableHeader>
      <TableBody>
        {String(p.rows).split(';').map(r => r.trim()).filter(Boolean).map((row, i) => <TableRow key={i}>{listOf(row).map((cell, j) => <TableCell key={j}>{cell}</TableCell>)}</TableRow>)}
      </TableBody>
    </Table>
  ),
};
