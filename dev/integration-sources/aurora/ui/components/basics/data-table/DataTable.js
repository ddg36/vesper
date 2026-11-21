const { html } = globalThis;
const { useState, useMemo } = globalThis.preactHooks;
import { Table, TableHeader, TableBody, TableRow, TableHead, TableCell } from '/ui/components/basics/table/Table.js';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.js';
import { Button } from '/ui/components/basics/button/Button.js';
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// No reinventa Table -- lo compone con selección de filas y orden por
// columna encima. `columns`: [{ key, label, sortable }]. `data`: array de
// objetos planos con esas keys.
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

  return html`
    <div class="flex flex-col gap-3">
      <${Table}>
        <${TableHeader}>
          <${TableRow}>
            <${TableHead} className="au-data-table-checkbox-cell">
              <${Checkbox} checked=${allState} onCheckedChange=${toggleAll} />
            <//>
            ${columns.map(col => html`
              <${TableHead} key=${col.key}>
                ${col.sortable ? html`
                  <button type="button" class="au-data-table-sort-btn" onClick=${() => toggleSort(col.key)}>
                    ${col.label}
                    <${Icon} name=${sort?.key === col.key && sort.dir === 'desc' ? 'chevronDown' : 'chevronDown'} size=${12} class=${sort?.key === col.key ? (sort.dir === 'asc' ? 'au-data-table-sort-icon-asc' : 'au-data-table-sort-icon-desc') : 'au-data-table-sort-icon-idle'} />
                  <//>
                ` : col.label}
              <//>
            `)}
          <//>
        <//>
        <${TableBody}>
          ${sorted.map((row, i) => {
            const id = getRowId(row, i);
            return html`
              <${TableRow} key=${id} selected=${selected.has(id)}>
                <${TableCell} className="au-data-table-checkbox-cell">
                  <${Checkbox} checked=${selected.has(id)} onCheckedChange=${() => toggleRow(id)} />
                <//>
                ${columns.map(col => html`<${TableCell} key=${col.key}>${row[col.key]}<//>`)}
              <//>
            `;
          })}
        <//>
      <//>
      <div class="flex items-center justify-between">
        <p class="au-data-table-summary">${selected.size} de ${sorted.length} fila(s) seleccionadas.<//>
      </div>
    </div>
  `;
}


const COLUMNS = [
  { key: 'name', label: 'Nombre', sortable: true },
  { key: 'email', label: 'Email', sortable: true },
  { key: 'role', label: 'Rol' },
];

const DATA = [
  { id: 1, name: 'Deml', email: 'deml@aurora.dev', role: 'Admin' },
  { id: 2, name: 'Ana', email: 'ana@aurora.dev', role: 'Editor' },
  { id: 3, name: 'Bruno', email: 'bruno@aurora.dev', role: 'Viewer' },
  { id: 4, name: 'Carla', email: 'carla@aurora.dev', role: 'Editor' },
];

export function Demo() {
  return html`<${DataTable} columns=${COLUMNS} data=${DATA} getRowId=${row => row.id} />`;
}
