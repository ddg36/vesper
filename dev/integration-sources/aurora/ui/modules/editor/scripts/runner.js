import { postJSON } from '../../../components/shared/api.js';
import { listar as listarWorkspace, leer as leerWorkspace, escribir as escribirWorkspace } from '../../../components/shared/fs.js?v=v2-aurora-workspace';

export const EDITOR_ROOT = '.';

export async function listar(path = EDITOR_ROOT) {
  return listarWorkspace(path);
}

export async function leer(path) {
  return leerWorkspace(path);
}

export function escribir(path, content) {
  return escribirWorkspace(path, content);
}

export function detectarLang(nombre) {
  if (/\.py$/.test(nombre)) return 'py';
  if (/\.(js|mjs)$/.test(nombre)) return 'js';
  if (/\.sh$/.test(nombre)) return 'sh';
  return null;
}

export function ejecutar(lang, code, timeout = 30) {
  return postJSON('/runtime/code/run', { lang, code, timeout });
}
