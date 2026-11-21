// Aurora Files: reemplazo de nexus para leer/crear/manipular archivos desde
// notas. Limite por defecto es user/ entero (server-side, ver
// src/aurora_files/config.py); "Acceso extendido" (salir de user/, ej.
// Downloads) se activa por usuario desde Ajustes -- ver
// src/aurora_files/access.py.
import { getJSON, postJSON } from './api.js';
import { posixDirname, sanitizeMissingName } from './markdown-parser.js';

export const ROOT = '.';
export const SKIP_DIRS = new Set(['node_modules', '.git', '__pycache__', '.venv', 'venv', 'dist', 'build', 'coverage']);

export async function listar(path = ROOT) {
  const out = await getJSON(`/aurora-files/list?path=${encodeURIComponent(path)}`);
  return out.entries || [];
}

export async function leer(path) {
  const out = await getJSON(`/aurora-files/read?path=${encodeURIComponent(path)}`);
  return out.content || '';
}

export async function escribir(path, content) {
  return postJSON('/aurora-files/write', { path, content });
}

export async function crearDir(path) {
  return postJSON('/aurora-files/mkdir', { path });
}

export async function borrar(path) {
  return postJSON('/aurora-files/delete', { path });
}

export async function mover(from, to) {
  return postJSON('/aurora-files/move', { from, to });
}

export async function renombrar(path, newName) {
  return postJSON('/aurora-files/rename', { path, new_name: newName });
}

export async function stat(path) {
  const out = await getJSON(`/aurora-files/stat?path=${encodeURIComponent(path)}`);
  return out.ok ? out : null;
}

export async function crearMissingNote(target, baseDir = ROOT) {
  const name = sanitizeMissingName(target).replace(/\.md$/i, '') + '.md';
  const dir = baseDir || ROOT;
  const path = dir.endsWith('/') ? `${dir}${name}` : `${dir}/${name}`;
  await escribir(path, `# ${name.replace(/\.md$/i, '')}\n\n`);
  return path;
}

export async function listarMarkdown(raiz = ROOT, maxFiles = 900) {
  const files = [];

  async function walk(path) {
    if (files.length >= maxFiles) return;
    const parts = path.split('/').filter(Boolean);
    if (parts.some(p => SKIP_DIRS.has(p))) return;

    let entries;
    try {
      entries = await listar(path);
    } catch {
      return;
    }

    for (const entry of entries) {
      if (files.length >= maxFiles) return;
      if (entry.type === 'dir') {
        await walk(entry.path);
      } else if (/\.md$/i.test(entry.name)) {
        files.push(entry);
      }
    }
  }

  await walk(raiz);
  return files;
}

export async function leerArchivosMarkdown(files) {
  const out = new Map();
  for (const file of files) {
    try {
      out.set(file.path, await leer(file.path));
    } catch {
      out.set(file.path, '');
    }
  }
  return out;
}

// "Abrir en el explorador del sistema" usa el runtime shell de Aurora (/runtime/shell/run)
// a proposito -- es ejecucion de shell, no almacenamiento de archivos, no
// entra en lo que Aurora Files reemplaza. posixDirname se reusa aca para no
// duplicar esa logica de recorte de ruta.
export { posixDirname };
