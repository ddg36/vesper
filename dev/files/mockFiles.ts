// Vite-only in-memory FileProvider. UI interactions here never touch disks.
// The production Files tab injects localFiles, not this module.
import type { Entry, FileProvider, Root, Listing } from '../../app/ui/src/modules/files/scripts/service';

const date = new Date('2026-11-15T16:30:00-05:00').getTime();
const folder = (name: string, path: string): Entry => ({ name, path, kind: 'directory', size: 0, modified: date });
const file = (name: string, path: string, size: number): Entry => ({ name, path, kind: 'file', size, modified: date });
const join = (path: string, name: string) => path ? `${path}/${name}` : name;
const key = (id: string, path = '') => `${id}\0${path}`;
const roots: Root[] = [
  { id: 'home', name: 'Laptop', path: 'C:\\Users\\Administrator\\Downloads', device: 'Laptop · Windows', platform: 'windows', online: true },
  { id: 'ubuntu', name: 'Servidor Ubuntu', path: '/home/deml', device: 'Servidor · Ubuntu', platform: 'linux', online: true },
  { id: 'pc-win', name: 'Servidor Windows', path: 'C:\\Games', device: 'Servidor · Windows', platform: 'windows', online: false },
];
const tree = new Map<string, Entry[]>([
  [key('home'), [
    folder('vesper', 'vesper'), folder('aurora', 'aurora'), folder('Left 4 Dead 2', 'Left 4 Dead 2'),
    folder('3d-projects', '3d-projects'), folder('models', 'models'),
    file('Vesper-0.6.0-x64.exe', 'Vesper-0.6.0-x64.exe', 43_360_768),
    file('server-notes.md', 'server-notes.md', 14_725),
    file('.env.example', '.env.example', 181),
    file('reference-image.png', 'reference-image.png', 2_685_900),
    file('stage-preview.mp4', 'stage-preview.mp4', 141_902_000),
  ]],
  [key('home', 'vesper'), [
    folder('ui', 'vesper/ui'), folder('crate', 'vesper/crate'), folder('docs', 'vesper/docs'),
    file('README.md', 'vesper/README.md', 12_005),
  ]],
  [key('home', 'vesper/ui'), [
    folder('src', 'vesper/ui/src'), folder('components', 'vesper/ui/components'),
    file('Files.tsx', 'vesper/ui/Files.tsx', 11_226),
  ]],
  [key('home', 'aurora'), [
    folder('extensions', 'aurora/extensions'), folder('src', 'aurora/src'),
    file('README.md', 'aurora/README.md', 9_892),
  ]],
  [key('home', 'Left 4 Dead 2'), [
    folder('addons', 'Left 4 Dead 2/addons'),
    folder('cfg', 'Left 4 Dead 2/cfg'),
    file('server.cfg', 'Left 4 Dead 2/server.cfg', 7_228),
  ]],
  [key('home', '3d-projects'), [
    folder('scenes', '3d-projects/scenes'), file('lyralei.blend', '3d-projects/lyralei.blend', 225_341_290),
  ]],
  [key('home', 'models'), [
    file('qwen-quant.gguf', 'models/qwen-quant.gguf', 10_874_005_912),
  ]],
  [key('ubuntu'), [
    folder('models', 'models'), folder('Downloads', 'Downloads'), folder('datasets', 'datasets'),
    folder('comfyui', 'comfyui'), folder('shared', 'shared'),
    file('power-monitor.sh', 'power-monitor.sh', 4_811),
    file('inference-notes.txt', 'inference-notes.txt', 18_944),
  ]],
  [key('ubuntu', 'models'), [
    folder('qwen', 'models/qwen'), folder('flint', 'models/flint'),
    file('README.md', 'models/README.md', 1_224),
  ]],
  [key('ubuntu', 'models/qwen'), [
    file('qwen-35b-nvfp4.safetensors', 'models/qwen/qwen-35b-nvfp4.safetensors', 22_902_906_880),
  ]],
  [key('ubuntu', 'Downloads'), [
    file('new-model.gguf', 'Downloads/new-model.gguf', 12_184_624_128),
  ]],
  [key('ubuntu', 'shared'), [
    folder('l4d2', 'shared/l4d2'), folder('backups', 'shared/backups'),
  ]],
  [key('ubuntu', 'comfyui'), [
    folder('models', 'comfyui/models'), file('workflow.json', 'comfyui/workflow.json', 13_840),
  ]],
]);

function assertRoot(id: string) {
  const root = roots.find(r => r.id === id);
  if (!root) throw new Error('files.not_found');
  if (!root.online) throw new Error('files.device_offline');
  return root;
}
function locate(root: string, path: string): { parent: Entry[]; item: Entry } {
  if (!path || path.startsWith('/') || path.includes('..') || path.includes('\\')) throw new Error('files.invalid_path');
  const slash = path.lastIndexOf('/');
  const parentPath = slash === -1 ? '' : path.slice(0, slash);
  const parent = tree.get(key(root, parentPath));
  const item = parent?.find(e => e.path === path);
  if (!parent || !item) throw new Error('files.not_found');
  return { parent, item };
}
function validName(name: string) {
  if (!name.trim() || name.trim() !== name || /[/\\:\0]/.test(name) || name === '.' || name === '..') throw new Error('files.invalid_path');
}
function entries(root: string, path: string): Entry[] {
  assertRoot(root);
  const found = tree.get(key(root, path));
  if (!found) throw new Error('files.not_found');
  return found;
}
function unique(parent: Entry[], name: string) {
  validName(name);
  if (parent.some(e => e.name.toLocaleLowerCase() === name.toLocaleLowerCase())) throw new Error('files.already_exists');
}
export const mockFiles: FileProvider = {
  async getRoots() { return { roots: roots.map(r => ({ ...r })) }; },
  async list(id, path): Promise<Listing> {
    const root = assertRoot(id);
    const list = [...entries(id, path)].sort((a,b) => Number(b.kind === 'directory') - Number(a.kind === 'directory') || a.name.localeCompare(b.name));
    return { path, root: root.path, entries: list, total: list.length, truncated: false };
  },
  async addRoot(path, name) {
    if (!path.trim()) throw new Error('files.invalid_path');
    const root: Root = { id: `mock-${roots.length}`, name: name || path.split(/[\\/]/).pop() || 'Folder', path, device: 'Laptop · Windows', platform: 'windows', online: true };
    roots.push(root); tree.set(key(root.id), []);
    return { root: { ...root } };
  },
  async removeRoot(id) {
    if (id === 'home') throw new Error('files.invalid_path');
    const index = roots.findIndex(r => r.id === id);
    if (index === -1) throw new Error('files.not_found');
    roots.splice(index, 1);
    for (const k of tree.keys()) if (k.startsWith(`${id}\0`)) tree.delete(k);
  },
  async mkdir(root, path, name) {
    const list = entries(root, path);
    unique(list, name);
    list.push(folder(name, join(path, name)));
    tree.set(key(root, join(path, name)), []);
  },
  async rename(root, path, name) {
    const { parent, item } = locate(root, path);
    unique(parent.filter(e => e !== item), name);
    const oldPath = item.path;
    const slash = oldPath.lastIndexOf('/');
    item.name = name; item.path = join(slash < 0 ? '' : oldPath.slice(0, slash), name);
    if (item.kind === 'directory') {
      const changed: [string, Entry[]][] = [];
      for (const [k, value] of tree) {
        const prefix = `${root}\0`;
        if (k.startsWith(prefix) && (k.slice(prefix.length) === oldPath || k.slice(prefix.length).startsWith(`${oldPath}/`))) {
          changed.push([k, value]);
        }
      }
      for (const [k, value] of changed) {
        tree.delete(k);
        const next = `${root}\0${item.path}${k.slice((root + '\0' + oldPath).length)}`;
        for (const child of value) child.path = item.path + child.path.slice(oldPath.length);
        tree.set(next, value);
      }
    }
  },
  async transfer(fromRoot, fromPath, toRoot, toPath, move) {
    assertRoot(fromRoot); assertRoot(toRoot);
    const { parent, item } = locate(fromRoot, fromPath);
    const target = entries(toRoot, toPath);
    unique(target, item.name);
    if (item.kind === 'directory' && (!move || fromRoot !== toRoot || toPath.startsWith(fromPath))) throw new Error('files.invalid_path');
    const next = { ...item, path: join(toPath, item.name) };
    target.push(next);
    if (move) {
      parent.splice(parent.indexOf(item), 1);
      if (item.kind === 'directory') {
        const prefix = `${fromRoot}\0${fromPath}`;
        for (const [k, value] of [...tree]) if (k === prefix || k.startsWith(prefix + '/')) {
          tree.delete(k);
          for (const e of value) e.path = next.path + e.path.slice(fromPath.length);
          tree.set(`${toRoot}\0${next.path}${k.slice(prefix.length)}`, value);
        }
      }
    }
  },
  async upload(root, path, blob) {
    const list = entries(root, path);
    unique(list, blob.name);
    list.push(file(blob.name, join(path, blob.name), blob.size));
  },
  downloadUrl() { return null; },
};
