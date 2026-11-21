const html = (...args) => globalThis.html(...args);
const { useState, useEffect, useRef } = globalThis.preactHooks;
import { WIKI_ROOT, asegurarRaiz, listar, leer, escribir, borrar, crearDir, mover } from '../scripts/fs.js?v=v2-aurora-workspace';
import { renderMarkdown } from '../../../components/shared/markdown.js';
import { crearAutosave } from '../../../components/shared/autosave.js';
import { setViewActions, clearViewActions } from '../../footer/scripts/registry.js';
import { getJSON } from '../../../components/shared/api.js';
import { FileTree } from '../../../components/shared/FileTree.js';
import { SplitPane } from '../../../components/shared/SplitPane.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { ConfirmDialog } from '../../../components/shared/confirm-dialog.js';
import { Icon } from '../../../components/basics/_shared/Icon.js';
import { Button } from '../../../components/basics/button/Button.js';
import { Input } from '../../../components/basics/input/Input.js';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from '../../../components/basics/empty/Empty.js';

export default function Wiki() {
  const [raiz, setRaiz] = useState([]);
  const [abierto, setAbierto] = useState({});
  const [archivo, setArchivo] = useState(null);
  const [contenido, setContenido] = useState('');
  const [sucio, setSucio] = useState(false);
  const [preview, setPreview] = useState(false);
  const [msg, setMsg] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [query, setQuery] = useState('');
  const [resultados, setResultados] = useState(null);
  const autosave = useRef(null);

  if (!autosave.current) {
    autosave.current = crearAutosave({
      save: async (texto, { archivo }) => escribir(archivo, texto),
      canSave: ({ archivo }) => Boolean(archivo),
      onDirty: setSucio,
      onMessage: setMsg,
    });
  }

  const recargar = () => listar().then(setRaiz).catch(() => setRaiz([]));

  useEffect(() => {
    asegurarRaiz().then(recargar).catch(recargar);
  }, []);

  const toggle = (path) => setAbierto(prev => ({ ...prev, [path]: !prev[path] }));

  const abrir = async (path) => {
    setArchivo(path);
    setContenido(await leer(path));
    setSucio(false);
    setPreview(path.endsWith('.md'));
  };

  const onEdit = (texto) => {
    setContenido(texto);
    setSucio(true);
    autosave.current.schedule(texto, { archivo });
  };

  const nuevoArchivo = async () => {
    const nombre = await ConfirmDialog.show({ title: 'Nuevo archivo', message: 'Nombre del archivo', input: { placeholder: 'ej: notas.md' } });
    if (!nombre) return;
    const path = `${WIKI_ROOT}/${nombre}`;
    await escribir(path, `# ${nombre.replace(/\.md$/, '')}\n\n`);
    await recargar();
    abrir(path);
  };

  const nuevaCarpeta = async () => {
    const nombre = await ConfirmDialog.show({ title: 'Nueva carpeta', message: 'Nombre de la carpeta', input: {} });
    if (!nombre) return;
    await crearDir(`${WIKI_ROOT}/${nombre}`);
    recargar();
  };

  const borrarActual = async () => {
    if (!archivo) return;
    if (!(await ConfirmDialog.show({ title: 'Borrar archivo', message: `¿Borrar ${archivo.split('/').pop()}?`, confirmLabel: 'Borrar', danger: true }))) return;
    await borrar(archivo);
    setArchivo(null);
    setContenido('');
    recargar();
  };

  const renombrar = async () => {
    if (!archivo) return;
    const nuevo = await ConfirmDialog.show({ title: 'Renombrar', message: 'Nuevo nombre', input: { value: archivo.split('/').pop() } });
    if (!nuevo) return;
    const destino = archivo.split('/').slice(0, -1).join('/') + '/' + nuevo;
    await mover(archivo, destino);
    setArchivo(destino);
    recargar();
  };

  const buscar = async (texto) => {
    const t = (texto ?? query).trim();
    if (!t) { setResultados(null); return; }
    try {
      const r = await getJSON(`/db/wiki/grep?q=${encodeURIComponent(t)}`);
      setResultados(r);
    } catch {
      setResultados([]);
    }
  };

  const abrirResultado = (relPath) => {
    setBuscando(false);
    setResultados(null);
    abrir(`${WIKI_ROOT}/${relPath}`);
  };

  useEffect(() => {
    setViewActions([
      { id: 'wiki-nuevo', icon: 'file-text', title: 'Nuevo archivo', onClick: nuevoArchivo },
      { id: 'wiki-carpeta', icon: 'folder', title: 'Nueva carpeta', onClick: nuevaCarpeta },
      { id: 'wiki-buscar', icon: 'search', title: 'Buscar en wiki', onClick: () => setBuscando(b => !b), active: () => buscando },
      { id: 'wiki-preview', icon: 'eye', title: 'Alternar vista previa', onClick: () => setPreview(p => !p), active: () => preview, disabled: () => !archivo },
      { id: 'wiki-renombrar', icon: 'edit', title: 'Renombrar', onClick: renombrar, disabled: () => !archivo },
      { id: 'wiki-borrar', icon: 'trash', title: 'Borrar', onClick: borrarActual, disabled: () => !archivo },
    ]);
    return () => clearViewActions();
  }, [archivo, preview, buscando]);

  useEffect(() => registerAIView({
    id: 'wiki',
    description: 'Base de conocimiento editable en archivos, distinta del lector documental MD.',
    actions: {
      status: { description: 'Resume documento y modo visual actuales.', readOnly: true, run: () => ({ root: WIKI_ROOT, file: archivo, dirty: sucio, preview, chars: contenido.length, searching: buscando }) },
      list_files: { description: 'Lista el árbol raíz de conocimiento.', readOnly: true, run: async () => listar() },
      read: { description: 'Lee un archivo de Wiki sin cambiar la interfaz.', input: { path: { type: 'string', required: true, maxLength: 1000 } }, readOnly: true, run: async ({ path }) => ({ path, content: await leer(path) }) },
      open: { description: 'Abre un archivo existente en Wiki.', input: { path: { type: 'string', required: true, maxLength: 1000 } }, run: async ({ path }) => { await abrir(path); return { path, opened: true }; } },
      search: { description: 'Busca texto indexado en Wiki.', input: { query: { type: 'string', required: true, maxLength: 1000 } }, readOnly: true, run: async ({ query }) => getJSON(`/db/wiki/grep?q=${encodeURIComponent(query)}`) },
    },
  }), [archivo, sucio, preview, contenido.length, buscando, raiz]);

  return html`
    <${SplitPane} sidebarClassName="p-2" sidebar=${html`
        <div class="flex items-center gap-1 mb-2">
          <${Icon} name="book" size=${15} />
          <strong class="text-xs flex-1" style="color:var(--aurora-text);">Wiki<//>
          <small style="color:var(--aurora-text-dim);">${raiz.length} raíces<//>
          <${Button} variant="ghost" size="sm" iconOnly icon="plus" onClick=${nuevoArchivo} title="Nuevo archivo" />
          <${Button} variant="ghost" size="sm" iconOnly icon="folder" onClick=${nuevaCarpeta} title="Nueva carpeta" />
        </div>
        <${FileTree} entries=${raiz} abierto=${abierto} onToggle=${toggle} onOpen=${abrir} seleccion=${archivo} loadChildren=${listar} />
        ${raiz.length === 0 && html`<div class="text-xs p-2" style="color:var(--aurora-text-dim);">Wiki vacía<//>`}
      `}>
        ${buscando && html`
          <div class="p-2 flex flex-col gap-2">
            <${Input} autofocus
              className="w-full"
              placeholder="Buscar en el contenido de la wiki…"
              value=${query}
              onInput=${e => { setQuery(e.target.value); buscar(e.target.value); }}
              onKeyDown=${e => e.key === 'Enter' && buscar()} />
            ${resultados && html`
              <div class="flex flex-col gap-1">
                ${resultados.length === 0 && html`<div class="text-[11px] px-1" style="color:var(--aurora-text-dim);">Sin resultados<//>`}
                ${resultados.map(r => html`
                  <button key=${r.path} onClick=${() => abrirResultado(r.path)}
                    class="text-left px-2 py-1.5 rounded" style="background:var(--aurora-surface-1);">
                    <div style="color:var(--aurora-text);" class="text-xs">${r.path}<//>
                    ${r.hits.map(h => html`<div class="text-[10px] truncate" style="color:var(--aurora-text-dim);">${h.linea}: ${h.texto}<//>`)}
                  </button>
                `)}
              </div>
            `}
          </div>
        `}
        ${archivo ? html`
          <div class="flex items-center gap-2 px-3 py-1.5 flex-wrap text-xs" style="border-bottom:1px solid var(--aurora-border);">
            <span class="flex items-center gap-1.5" style="color:var(--aurora-text);"><${Icon} name="file-text" size=${14}/>${archivo.replace(WIKI_ROOT + '/', '')}<//>
            <span style=${`color:${sucio ? 'var(--aurora-warning,#facc15)' : 'var(--aurora-text-dim)'};`}>${sucio ? 'sin guardar' : msg || 'guardado'}<//>
            <${Button} variant="outline" size="sm" active=${preview} icon="eye" onClick=${() => setPreview(!preview)}>Vista previa<//>
            <${Button} variant="ghost" size="sm" iconOnly icon="edit" onClick=${renombrar} title="Renombrar" />
            <${Button} variant="ghost" size="sm" iconOnly icon="trash" onClick=${borrarActual} title="Borrar" />
          </div>
          <div class=${`grid flex-1 min-h-0 ${preview ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <textarea
              class="p-3 text-xs font-mono outline-none resize-none min-h-0 bg-transparent"
              style="color:var(--aurora-text-muted);"
              value=${contenido}
              onInput=${e => onEdit(e.target.value)}
              spellcheck="false"
            />
            ${preview && html`
              <div class="p-4 overflow-auto text-xs"
                style="border-left:1px solid var(--aurora-border);background:color-mix(in srgb, var(--aurora-surface-1) 64%, transparent);color:var(--aurora-text);"
                dangerouslySetInnerHTML=${{ __html: renderMarkdown(contenido) }} />
            `}
          </div>
        ` : html`
          <${Empty}>
            <${EmptyHeader}>
              <${EmptyMedia} icon="book" />
              <${EmptyTitle}>Wiki lista<//>
              <${EmptyDescription}>Selecciona un archivo o crea uno nuevo.<//>
            <//>
          <//>
        `}
      </${SplitPane}>
  `;
}
