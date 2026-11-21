// Corpus unificado: junta las paginas de Notas (JSON, virtuales) con los
// archivos .md reales del workspace, para que ambos aparezcan juntos en el
// grafo/arbol/busqueda de NotesExplorer.
//
// A proposito NO importa notas.js aca: este archivo vive dentro del mismo
// grafo de modulos que scratchpad.js (que ya tiene la instancia correcta y
// cargada de notas.js), asi que recibe lo que necesita por parametro en vez
// de reimportar y arriesgar una segunda instancia de modulo con doc vacio.

export const SCRATCHPAD_URI_PREFIX = 'scratchpad://';

export function pageToVirtualFile(page) {
  return {
    path: `${SCRATCHPAD_URI_PREFIX}${page.id}`,
    name: `${page.title || 'Untitled'}.md`,
    type: 'file',
    size: 0,
    virtual: true,
    pageId: page.id,
  };
}

export function isVirtualPath(path) {
  return typeof path === 'string' && path.startsWith(SCRATCHPAD_URI_PREFIX);
}

export function virtualPathToPageId(path) {
  return isVirtualPath(path) ? path.slice(SCRATCHPAD_URI_PREFIX.length) : null;
}

/**
 * @param {object} params
 * @param {{pages: Array}} params.doc - doc actual de scratchpad (ya cargado)
 * @param {(page: object) => string} params.exportarPaginaMd
 * @param {Array<{path:string,name:string,type:string,size:number}>} [params.realFiles]
 * @param {Map<string,string>} [params.realTexts]
 */
export function buildUnifiedCorpus({ doc, exportarPaginaMd, realFiles = [], realTexts = new Map() }) {
  const pages = Array.isArray(doc?.pages) ? doc.pages : [];
  const pageFiles = pages.map(pageToVirtualFile);
  const pageTexts = new Map(pages.map(p => [`${SCRATCHPAD_URI_PREFIX}${p.id}`, exportarPaginaMd(p)]));

  return {
    files: [...pageFiles, ...realFiles],
    texts: new Map([...pageTexts, ...realTexts]),
  };
}
