const html = (...args) => globalThis.html(...args);
const { useState, useEffect, useRef } = globalThis.preactHooks;
import { EDITOR_ROOT, listar, leer, escribir, detectarLang, ejecutar } from '../scripts/runner.js?v=v3-aurora-workspace';
import { setViewActions, clearViewActions } from '../../footer/scripts/registry.js';
import { crearAutosave } from '../../../components/shared/autosave.js';
import { FileTree } from '../../../components/shared/FileTree.js';
import { SplitPane } from '../../../components/shared/SplitPane.js';
import { registerAIView } from '../../../components/shared/ai-view-actions.js';
import { ConfirmDialog } from '../../../components/shared/confirm-dialog.js';
import { Button } from '../../../components/basics/button/Button.js';
import { NativeSelect } from '../../../components/basics/native-select/NativeSelect.js';

export default function Editor() {
  const [raiz, setRaiz] = useState([]);
  const [abierto, setAbierto] = useState({});
  const [archivo, setArchivo] = useState(null);
  const [codigo, setCodigo] = useState('');
  const [lang, setLang] = useState('py');
  const [sucio, setSucio] = useState(false);
  const [salida, setSalida] = useState(null);
  const [corriendo, setCorriendo] = useState(false);
  const [msg, setMsg] = useState('');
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
  useEffect(() => { recargar(); }, []);

  useEffect(() => registerAIView({
    id: 'editor',
    description: 'Editor y runner del sandbox de Aurora; inspecciona y abre archivos sin confundir edición visual con escritura autorizada.',
    actions: {
      status: {
        description: 'Devuelve archivo, lenguaje, suciedad, ejecución y salida actuales.',
        readOnly: true,
        run: () => ({ root: EDITOR_ROOT, archivo, lang, dirty: sucio, running: corriendo, chars: codigo.length, output: salida }),
      },
      list_files: {
        description: 'Lista el árbol raíz disponible en el sandbox.',
        readOnly: true,
        run: async () => listar(),
      },
      read: {
        description: 'Lee un archivo del sandbox sin modificar el editor.',
        input: { path: { type: 'string', required: true, maxLength: 1000 } },
        readOnly: true,
        run: async ({ path }) => ({ path, content: await leer(path) }),
      },
      open: {
        description: 'Abre un archivo del sandbox en el editor visual.',
        input: { path: { type: 'string', required: true, maxLength: 1000 } },
        run: async ({ path }) => { await abrir(path); return { path, opened: true }; },
      },
    },
  }), [archivo, lang, sucio, corriendo, codigo.length, salida, raiz]);

  const toggle = (path) => setAbierto(prev => ({ ...prev, [path]: !prev[path] }));

  const abrir = async (path) => {
    setArchivo(path);
    setCodigo(await leer(path));
    setSucio(false);
    setSalida(null);
    const l = detectarLang(path);
    if (l) setLang(l);
  };

  const onEdit = (texto) => {
    setCodigo(texto);
    setSucio(true);
    autosave.current.schedule(texto, { archivo });
  };

  const correr = async () => {
    if (corriendo || !codigo.trim()) return;
    setCorriendo(true);
    setSalida(null);
    try {
      setSalida(await ejecutar(lang, codigo));
    } catch (e) {
      setSalida({ ok: false, stderr: e.message, stdout: '', duracion_ms: 0 });
    }
    setCorriendo(false);
  };

  const nuevo = async () => {
    const nombre = await ConfirmDialog.show({ title: 'Nuevo archivo', message: 'Nombre del archivo', input: { placeholder: 'ej: script.py' } });
    if (!nombre) return;
    const path = `${EDITOR_ROOT}/${nombre}`;
    await escribir(path, '');
    await recargar();
    abrir(path);
  };

  useEffect(() => {
    setViewActions([
      { id: 'editor-nuevo', icon: '＋', title: 'Nuevo archivo', onClick: nuevo },
      { id: 'editor-run', icon: '▶', title: 'Ejecutar', onClick: correr, disabled: () => corriendo || !codigo.trim() },
    ]);
    return () => clearViewActions();
  }, [corriendo, codigo, lang]);

  return html`
    <${SplitPane} sidebarClassName="p-2" sidebar=${html`
        <div class="flex items-center gap-1 mb-2">
          <span class="text-xs font-semibold flex-1 inline-flex items-center gap-2" style="color:var(--aurora-text);">Editor<//>
          <${Button} variant="ghost" size="sm" iconOnly icon="plus" onClick=${nuevo} title="Nuevo archivo" />
        </div>
        <${FileTree} entries=${raiz} abierto=${abierto} onToggle=${toggle} onOpen=${abrir} seleccion=${archivo} loadChildren=${listar} />
        ${raiz.length === 0 && html`<div class="text-xs p-2" style="color:var(--aurora-text-dim);">Sandbox vacío</div>`}
      `}>
        <div class="flex items-center gap-2 px-3 py-1.5 text-xs flex-wrap" style="border-bottom:1px solid var(--aurora-border);">
          <span class="truncate flex-1 min-w-0" style="color:var(--aurora-text-dim);">${archivo ? archivo.replace(EDITOR_ROOT + '/', '') : 'sin archivo (modo scratch)'}</span>
          <span style="color:var(--aurora-text-dim);">${sucio ? '● sin guardar' : msg}</span>
          <${NativeSelect} value=${lang} onChange=${e => setLang(e.target.value)}>
            <option value="py">python</option>
            <option value="js">node</option>
            <option value="sh">bash</option>
          <//>
          <${Button} variant="primary" size="sm" icon="play"
            onClick=${correr}
            disabled=${corriendo || !codigo.trim()}
          >${corriendo ? 'Ejecutando…' : 'Ejecutar'}<//>
        </div>

        <textarea
          class="flex-1 bg-transparent p-3 text-xs font-mono outline-none resize-none min-h-0"
          style="color:var(--aurora-text-muted);"
          placeholder="Escribí código acá y ejecutalo en el sandbox…"
          value=${codigo}
          onInput=${e => onEdit(e.target.value)}
          spellcheck="false"
        />

        ${salida && html`
          <div class="p-2 max-h-56 overflow-y-auto text-xs font-mono shrink-0" style="border-top:1px solid var(--aurora-border);">
            <div class="flex items-center gap-2 mb-1 text-[10px] uppercase tracking-wider">
              <span style=${`color:${salida.ok ? 'var(--aurora-success,#4ade80)' : 'var(--aurora-error,#f87171)'};`}>${salida.ok ? '✓ exit 0' : `✗ exit ${salida.code ?? '?'}`}</span>
              <span style="color:var(--aurora-text-dim);">${salida.duracion_ms} ms</span>
            </div>
            ${salida.stdout && html`<pre class="whitespace-pre-wrap" style="color:var(--aurora-text-muted);">${salida.stdout}<//>`}
            ${salida.stderr && html`<pre class="whitespace-pre-wrap" style="color:var(--aurora-error,#f87171);opacity:.8;">${salida.stderr}<//>`}
            ${!salida.stdout && !salida.stderr && html`<div style="color:var(--aurora-text-dim);">(sin salida)<//>`}
          </div>
        `}
      </${SplitPane}>
  `;
}
