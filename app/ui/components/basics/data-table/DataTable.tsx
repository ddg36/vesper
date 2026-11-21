import { h } from 'preact';
import { useState, useMemo } from 'preact/hooks';
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '/ui/components/basics/table/Table.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './data-table.css';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

// Doesn't reinvent Table -- composes it with row selection and column
// sorting on top. `columns`: [{ key, label, sortable }]. `data`: array of
// flat objects with those keys.
export function DataTable({ columns, data, getRowId = (row, i) => i }) {
  const [selected, setSelected] = useState(() => new Set());
  const [sort, setSort] = useState(null);

  const sorted = useMemo(() => {
    if (!sort) return data;
    const { key, dir } = sort;
    return [...data].sort((a, b) => {
      const av = a[key];
      const bv = b[key];
      const cmp = typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return dir === 'asc' ? cmp : -cmp;
    });
  }, [data, sort]);

  function toggleSort(key) {
    setSort(prev => {
      if (!prev || prev.key !== key) return { key, dir: 'asc' };
      if (prev.dir === 'asc') return { key, dir: 'desc' };
      return null;
    });
  }

  function toggleRow(id) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(prev => (prev.size === sorted.length ? new Set() : new Set(sorted.map(getRowId))));
  }

  const allState = selected.size === 0 ? false : selected.size === sorted.length ? true : 'indeterminate';

  return <Stack gap={3}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="vesper-data-table-checkbox-cell">
              <Checkbox checked={allState} onCheckedChange={toggleAll}  />
            </TableHead>
            {columns.map(col => (
              <TableHead key={col.key}>
                {col.sortable ? <button type="button" class="vesper-data-table-sort-btn" onClick={() => toggleSort(col.key)}>
                    {col.label}
                    <Icon name={sort?.key === col.key && sort.dir === 'desc' ? 'chevronDown' : 'chevronDown'} size={12} class={sort?.key === col.key ? (sort.dir === 'asc' ? 'vesper-data-table-sort-icon-asc' : 'vesper-data-table-sort-icon-desc') : 'vesper-data-table-sort-icon-idle'}  />
                  </button> : col.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((row, i) => {
            const id = getRowId(row, i);
            return <TableRow key={id} selected={selected.has(id)}>
                <TableCell className="vesper-data-table-checkbox-cell">
                  <Checkbox checked={selected.has(id)} onCheckedChange={() => toggleRow(id)} />
                </TableCell>
                {columns.map(col => <TableCell key={col.key}>{row[col.key]}</TableCell>)}
              </TableRow>
            ;
          })}
        </TableBody>
      </Table>
      <Row gap={0} justify="between">
        <p class="vesper-data-table-summary">{selected.size} of {sorted.length} row(s) selected.</p>
      </Row>
    </Stack>
  ;
}
