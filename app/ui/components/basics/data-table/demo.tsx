import { DataTable } from './DataTable.tsx';

const COLUMNS = [
  { key: 'name', label: 'Name', sortable: true },
  { key: 'email', label: 'Email', sortable: true },
  { key: 'role', label: 'Role' },
];

const DATA = [
  { id: 1, name: 'Vesper', email: 'vesper@vesper.dev', role: 'Admin' },
  { id: 2, name: 'Ana', email: 'ana@vesper.dev', role: 'Editor' },
  { id: 3, name: 'Bruno', email: 'bruno@vesper.dev', role: 'Viewer' },
  { id: 4, name: 'Carla', email: 'carla@vesper.dev', role: 'Editor' },
];

export function Demo() {
  return <DataTable columns={COLUMNS} data={DATA} getRowId={row => row.id} />;
}
