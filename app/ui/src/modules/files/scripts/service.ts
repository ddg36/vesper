// Shared Files API contract. Both the installed tab and Vite's design
// preview use this interface. No file bytes are routed through frontend state.
import { api, upload } from '../../../api';

export interface Root {
  id: string;
  name: string;
  path: string;
  device?: string;
  platform?: 'windows' | 'linux';
  online?: boolean;
}
export function rootPlatform(root: Root): 'windows' | 'linux' {
  return root.platform ?? (root.path.startsWith('\\') || /^[a-z]:/i.test(root.path) ? 'windows' : 'linux');
}
export interface Entry {
  name: string;
  path: string;
  kind: 'file' | 'directory' | 'link';
  size: number;
  modified: number | null;
}
export interface Listing {
  path: string;
  root: string;
  entries: Entry[];
  total: number;
  truncated: boolean;
}
export interface FileProvider {
  getRoots(): Promise<{ roots: Root[] }>;
  list(root: string, path: string): Promise<Listing>;
  addRoot(path: string, name?: string): Promise<{ root: Root }>;
  removeRoot(id: string): Promise<unknown>;
  mkdir(root: string, path: string, name: string): Promise<unknown>;
  rename(root: string, path: string, name: string): Promise<unknown>;
  transfer(root: string, path: string, toRoot: string, toPath: string, move: boolean): Promise<unknown>;
  upload(root: string, path: string, file: File): Promise<unknown>;
  downloadUrl(root: string, path: string): string | null;
}
export const filesLocation = (root: string, path = '') =>
  `?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`;

export const localFiles: FileProvider = {
  getRoots: () => api('/files/roots'),
  list: (root, path) => api(`/files/list${filesLocation(root, path)}`),
  addRoot: (path, name) => api('/files/roots', { path, name }),
  removeRoot: id => api(`/files/roots/${encodeURIComponent(id)}`, undefined, 'DELETE'),
  mkdir: (root, path, name) => api('/files/mkdir', { root, path, name }),
  rename: (root, path, name) => api('/files/rename', { root, path, name }),
  transfer: (root, path, to_root, to_path, move_file) =>
    api('/files/transfer', { root, path, to_root, to_path, move_file }),
  upload: (root, path, file) =>
    upload(`/files/upload${filesLocation(root, path)}&name=${encodeURIComponent(file.name)}`, file),
  downloadUrl: (root, path) => `/api/files/download${filesLocation(root, path)}`,
};
