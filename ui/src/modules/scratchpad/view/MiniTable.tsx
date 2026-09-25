// A mini table block: editable header and cells, rows and columns added or
// removed. The cells are the block's data; the server derives its searchable text.
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { t } from '../../../i18n';
import { Row } from '/ui/components/basics/layout/Layout.tsx';

export interface TableData { columns: string[]; rows: string[][] }

export const emptyTable = (first = ''): TableData => ({ columns: [first, ''], rows: [['', '']] });

export function MiniTable({ data, onChange }: { data: TableData; onChange: (data: TableData) => void }) {
  const { columns, rows } = data;
  const setColumn = (c: number, value: string) => onChange({ columns: columns.map((v, i) => (i === c ? value : v)), rows });
  const setCell = (r: number, c: number, value: string) =>
    onChange({ columns, rows: rows.map((row, i) => (i === r ? row.map((v, j) => (j === c ? value : v)) : row)) });
  const cell = (value: string, label: string, set: (value: string) => void) =>
    <Input className="vesper-mini-table-input" value={value} aria-label={label} onInput={(e: any) => set(e.currentTarget.value)} />;

  return (
    <div class="vesper-mini-table">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((name, c) => <TableHead key={c}>{cell(name, t('scratchpad.column', { n: c + 1 }), v => setColumn(c, v))}</TableHead>)}
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, r) => (
            <TableRow key={r}>
              {row.map((value, c) => <TableCell key={c}>{cell(value, t('scratchpad.cell', { row: r + 1, column: c + 1 }), v => setCell(r, c, v))}</TableCell>)}
              <TableCell>
                <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('scratchpad.delete_row')} aria-label={t('scratchpad.delete_row')}
                  onClick={() => onChange({ columns, rows: rows.filter((_, i) => i !== r) })} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Row gap={1}>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => onChange({ columns, rows: [...rows, columns.map(() => '')] })}>{t('scratchpad.add_row')}</Button>
        <Button size="sm" variant="ghost" icon="plus" onClick={() => onChange({ columns: [...columns, ''], rows: rows.map(row => [...row, '']) })}>{t('scratchpad.add_column')}</Button>
        {columns.length > 1 && (
          <Button size="sm" variant="ghost" icon="minus" onClick={() => onChange({ columns: columns.slice(0, -1), rows: rows.map(row => row.slice(0, -1)) })}>{t('scratchpad.remove_column')}</Button>
        )}
      </Row>
    </div>
  );
}
