// Workspace de Aurora: montaje virtual sobre user/workspace/ mediante Aurora Files.
// La UI conserva rutas relativas ('.', 'wiki/...') para no acoplarse a la
// ubicación física ni al antiguo árbol Nexus.
import {
  SKIP_DIRS,
  listar as afListar,
  leer as afLeer,
  escribir as afEscribir,
  borrar as afBorrar,
  crearDir as afCrearDir,
  mover as afMover,
  stat as afStat,
} from './aurora-files.js?v=v2-workspace-move';

export { SKIP_DIRS };
export const WORKSPACE_ROOT = 'workspace';

function clean(path = '.') {
  const value = String(path ?? '.').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+|\/+$/g, '');
  return value === '.' ? '' : value;
}

function physical(path = '.') {
  const relative = clean(path);
  return relative ? `${WORKSPACE_ROOT}/${relative}` : WORKSPACE_ROOT;
}

function virtual(path) {
  const value = String(path || '').replace(/\\/g, '/');
  if (value === WORKSPACE_ROOT) return '.';
  if (value.startsWith(`${WORKSPACE_ROOT}/`)) return value.slice(WORKSPACE_ROOT.length + 1) || '.';
  return value || '.';
}

function virtualEntry(entry) {
  return entry ? { ...entry, path: virtual(entry.path) } : entry;
}

export async function asegurarRaiz(root = '.') {
  return afCrearDir(physical(root));
}

export async function listar(path = '.') {
  return (await afListar(physical(path))).map(virtualEntry);
}

export async function leer(path) {
  return afLeer(physical(path));
}

export async function escribir(path, content) {
  return afEscribir(physical(path), content);
}

export async function borrar(path) {
  return afBorrar(physical(path));
}

export async function crearDir(path) {
  return afCrearDir(physical(path));
}

export async function mover(from, to) {
  const out = await afMover(physical(from), physical(to));
  return out ? { ...out, from: virtual(out.from), to: virtual(out.to) } : out;
}

export async function stat(path) {
  const out = await afStat(physical(path));
  return out ? { ...out, path: virtual(out.path) } : null;
}

export async function tree(path = '.', depth = 5) {
  const lines = [clean(path) || '.'];
  async function walk(current, level) {
    if (level >= depth) return;
    let entries = [];
    try { entries = await listar(current); } catch { return; }
    for (const entry of entries.slice(0, 80)) {
      lines.push(`${'  '.repeat(level + 1)}${entry.name}${entry.type === 'dir' ? '/' : ''}`);
      if (entry.type === 'dir') await walk(entry.path, level + 1);
    }
  }
  await walk(path, 0);
  return lines.join('\n');
}
