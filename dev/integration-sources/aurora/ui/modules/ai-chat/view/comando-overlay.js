import { sessionTreeRows } from '../scripts/chat/pi-session-tree.js';
import { PiModelScope } from '../../../components/ai-chat/PiModelScope.js';
import { PiResourceManager } from '../../../components/ai-chat/PiResourceManager.js';
import { MessageEditor } from '../../../components/shared/message-editor.js';
import { copiarTexto } from '../../../components/shared/clipboard.js';
import { Button, Chip, AutoFitChips, Icon, Input } from '../../../components/index.js';
import { PI_ACTIONS, PI_SELECTOR_ACTIONS, matchesPiKey, piTreeNavigation } from '../scripts/chat/pi-keybindings.js';

const html = (...args) => globalThis.html(...args);
const { useEffect, useState, useRef } = globalThis.preactHooks;

const ICONOS = {
  tree: 'split', model: 'brain', thinking: 'brain', settings: 'settings', 'scoped-models': 'spark',
  session: 'chart', hotkeys: 'terminal', changelog: 'history', trust: 'key',
  copy: 'copy', export: 'file-text', share: 'link', login: 'key', logout: 'key',
  reload: 'refresh', new: 'plus', name: 'tag', compact: 'package',
  fork: 'split', clone: 'copy', import: 'download', quit: 'stop', resume: 'history',
  resources: 'package',
};

const TITULOS = {
  tree: 'Árbol de sesión', model: 'Modelo', settings: 'Configuración de Pi',
  thinking: 'Razonamiento de Pi',
  'scoped-models': 'Modelos y razonamiento de Pi', session: 'Sesión pi',
  hotkeys: 'Atajos de teclado', changelog: 'Historial de versiones',
  resume: 'Sesiones de Pi', fork: 'Ramificar desde un mensaje',
  resources: 'Recursos de Pi',
};

function tituloDe(comando) {
  return TITULOS[comando] || ('/' + comando);
}

export function ComandoOverlay({ comando, interactive, data, aplicando, bindings = {}, onClose, onAction }) {
  const cardRef = useRef(null);
  const [copiado, setCopiado] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [branchTarget, setBranchTarget] = useState(null);
  const [customSummary, setCustomSummary] = useState(false);
  const [soloFavoritos, setSoloFavoritos] = useState(false);
  const [modeloEnFoco, setModeloEnFoco] = useState(null);
  const [soloNombradas, setSoloNombradas] = useState(false);
  const [ordenSesiones, setOrdenSesiones] = useState('threaded');
  const cycleSessionOrder = () => setOrdenSesiones(value => ({ threaded: 'recent', recent: 'name', name: 'threaded', search: 'recent' })[value]);
  const [busquedaNativa, setBusquedaNativa] = useState('');
  const [ordenBusqueda, setOrdenBusqueda] = useState('relevance');
  const [mostrarRutas, setMostrarRutas] = useState(false);
  const [sessionFocused, setSessionFocused] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [logoutProvider, setLogoutProvider] = useState(null);
  const [authType, setAuthType] = useState('oauth');
  const [mostrarFechas, setMostrarFechas] = useState(false);
  const [plegadas, setPlegadas] = useState([]);
  const [nodoSeleccionado, setNodoSeleccionado] = useState(null);
  const [editandoEtiqueta, setEditandoEtiqueta] = useState(false);
  const [etiqueta, setEtiqueta] = useState('');
  useEffect(() => {
    if (branchTarget && !customSummary) cardRef.current?.querySelector('.comando-overlay-lista button')?.focus();
  }, [branchTarget, customSummary]);
  useEffect(() => setBusqueda(''), [comando]);
  useEffect(() => {
    if (!comando || aplicando) return;
    const card = cardRef.current;
    (card?.querySelector('input, textarea') || card?.querySelector('button.comando-overlay-item--actual') || card?.querySelector('button.comando-overlay-item') || card)?.focus();
  }, [comando, aplicando]);
  const sesionesFiltradas = (data?.sesiones || []).filter(s => (!soloNombradas || s.name) &&
    `${s.name || ''} ${s.firstMessage || ''} ${s.id}`.toLowerCase().includes(busqueda.toLowerCase()))
    .sort((a, b) => ordenSesiones === 'name' ? (a.name || a.firstMessage || '').localeCompare(b.name || b.firstMessage || '') : ordenSesiones === 'search' ? 0 : new Date(b.modified) - new Date(a.modified));
  const sesiones = ordenSesiones === 'threaded' && !busqueda.trim() && data.nativeSearch === undefined
    ? sessionTreeRows(sesionesFiltradas) : sesionesFiltradas;
  const modelos = (data?.modelos || []).filter(m => (!soloFavoritos || m.favorito) &&
    `${m.name} ${m.id} ${m.provider}`.toLowerCase().includes(busqueda.toLowerCase()));

  useEffect(() => {
    if (comando === 'copy' && data?.copiar) {
      copiarTexto(data.texto || '').then(ok => setCopiado(ok));
    }
  }, [comando, data]);

  if (!comando) return null;

  const filtros = [['default', 'Normal'], ['no-tools', 'Sin tools'], ['user-only', 'Mis mensajes'], ['labeled-only', 'Etiquetados'], ['all', 'Todo']];
  const selected = (data.nodos || []).find(n => n.id === nodoSeleccionado) || (data.nodos || []).find(n => n.actual) || data.nodos?.[0];
  const editLabel = () => { if (selected) { setEtiqueta(selected.label || ''); setEditandoEtiqueta(true); } };
  const renameSession = () => {
    const session = sesiones.find(s => s.path === sessionFocused) || sesiones.find(s => s.path === data.actual) || sesiones[0];
    if (session) setRenaming({ path: session.path, name: session.name || '' });
  };
  const saveName = () => {
    if (renaming?.name.trim()) { onAction('resume-rename', renaming); setRenaming(null); }
  };
  const selectDelete = () => {
    const session = sesiones.find(s => s.path === sessionFocused) || sesiones.find(s => s.path === data.actual) || sesiones[0];
    if (session) setDeleting(session);
  };
  const navigateBranch = (targetId, summarize, customInstructions) => {
    setBranchTarget(null); setCustomSummary(false);
    onAction('tree', '--navigate ' + JSON.stringify({ targetId, summarize, customInstructions }));
  };

  const onKeyDown = e => {
    if (e.isComposing || e.repeat) return;
    if (e.key === 'Escape') {
      e.stopPropagation(); e.preventDefault();
      if (deleting) setDeleting(null);
      else if (customSummary) setCustomSummary(false);
      else if (branchTarget) setBranchTarget(null);
      else onClose();
      return;
    }
    if (branchTarget) {
      if (!customSummary && ['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault();
        const items = [...cardRef.current.querySelectorAll('.comando-overlay-lista button')];
        const index = items.indexOf(document.activeElement);
        items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }
      return;
    }
    const match = id => matchesPiKey(e, bindings[id]);
    if (!aplicando && comando === 'tree' && !editandoEtiqueta) {
      const actions = ['default', 'noTools', 'userOnly', 'labeledOnly', 'all'];
      const filterIndex = actions.findIndex(id => match('app.tree.filter.' + id));
      if (filterIndex >= 0) { e.preventDefault(); onAction('tree', '--filter ' + filtros[filterIndex][0]); return; }
      if (match('app.tree.filter.cycleForward') || match('app.tree.filter.cycleBackward')) {
        e.preventDefault(); const direction = match('app.tree.filter.cycleForward') ? 1 : -1;
        const index = filtros.findIndex(([id]) => id === data.filtro);
        onAction('tree', '--filter ' + filtros[(index + direction + filtros.length) % filtros.length][0]); return;
      }
      if (match('app.tree.editLabel')) { e.preventDefault(); editLabel(); return; }
      if (match('app.tree.toggleLabelTimestamp')) { e.preventDefault(); setMostrarFechas(v => !v); return; }
      if (selected && (match('app.tree.foldOrUp') || match('app.tree.unfoldOrDown'))) {
        e.preventDefault();
        const next = piTreeNavigation(data.nodos, selected.id, match('app.tree.foldOrUp') ? 'up' : 'down', plegadas);
        if (next?.fold) setPlegadas(v => [...new Set([...v, next.fold])]);
        if (next?.unfold) setPlegadas(v => v.filter(id => id !== next.unfold));
        if (next?.focus) [...cardRef.current.querySelectorAll('[data-pi-entry-id]')].find(el => el.dataset.piEntryId === next.focus)?.focus();
        return;
      }
    }
    if (!aplicando && comando === 'resume' && !data.trash) {
      if (deleting) return;
      if (match('app.session.delete') || (match('app.session.deleteNoninvasive') && !busqueda && !busquedaNativa
          && !renaming && !e.target.value)) { e.preventDefault(); selectDelete(); return; }
      if (match('app.session.rename')) { e.preventDefault(); renameSession(); return; }
      if (match('app.session.toggleNamedFilter')) { e.preventDefault(); setSoloNombradas(v => !v); return; }
      if (match('app.session.toggleSort')) { e.preventDefault(); cycleSessionOrder(); return; }
      if (match('app.session.togglePath')) { e.preventDefault(); setMostrarRutas(v => !v); return; }
    }
    if (!aplicando && comando === 'model' && match('app.models.save')) {
      e.preventDefault();
      const id = document.activeElement?.dataset?.modelId || modelos[0]?.id;
      if (id) onAction('model-default', id);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const items = [...e.currentTarget.querySelectorAll('button.comando-overlay-item')];
      if (!items.length) return;
      e.preventDefault();
      const index = items.indexOf(document.activeElement);
      items[(index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
    }
  };

  return html`
    <div class="" onClick=${onClose} onKeyDown=${onKeyDown} tabIndex="-1">
      <div class="" ref=${cardRef} tabIndex="-1" role="dialog" aria-label=${tituloDe(comando)} onClick=${e => e.stopPropagation()}>
        <div class="">
          <span class="inline-flex gap-2"><${Icon} name=${ICONOS[comando] || 'settings'} size=${16}/> ${tituloDe(comando)}</span>
          <${Button} icon="close" iconOnly onClick=${onClose} title="Cerrar (Esc)" />
        </div>
        <div class="">
          ${aplicando && html`<div class="">Aplicando…</div>`}
          ${!aplicando && interactive && ['login', 'logout'].includes(comando) && html`
            <div class="">${comando === 'login' ? 'Selecciona cómo conectarte · gestor nativo de Pi' : 'Credenciales guardadas por Pi'}</div>
            ${comando === 'login' && html`<${AutoFitChips}>
              <${Chip} active=${authType === 'oauth'} onClick=${() => setAuthType('oauth')}>Cuenta OAuth<//>
              <${Chip} active=${authType === 'api_key'} onClick=${() => setAuthType('api_key')}>Clave API<//>
            <//>`}
            ${data.completed && html`<div class="">${data.completed === 'login' ? 'Credencial guardada por Pi.' : 'Credencial retirada de Pi. Las variables de entorno y models.json conservan su configuración.'}</div>`}
            <${Input} value=${busqueda} onInput=${e => setBusqueda(e.target.value)} placeholder="Buscar proveedor" autofocus />
            ${logoutProvider && html`
              <div class="">¿Retirar la credencial guardada de ${logoutProvider.name}?</div>
              <${Button} onClick=${() => { onAction('open-command', 'logout ' + logoutProvider.id); setLogoutProvider(null); }}>Confirmar salida<//>
              <${Button} onClick=${() => setLogoutProvider(null)}>Cancelar<//>
            `}
            <div class="">
              ${(data.providers || []).filter(p => (comando === 'login' ? authType === 'oauth' ? p.oauth : p.apiKey : p.stored) && `${p.id} ${p.name}`.toLowerCase().includes(busqueda.toLowerCase())).map(p => html`
                <button type="button" class=""
                  onClick=${() => comando === 'login' ? onAction('open-command', 'login ' + (authType === 'oauth' ? '--oauth ' : '') + p.id) : setLogoutProvider(p)}>
                  <span class="">${p.name}</span>
                  <span class="">${comando === 'logout' ? p.stored : authType === 'oauth' ? 'Cuenta OAuth' : 'Clave API'}${p.stored ? ' · guardada' : ''}</span>
                </button>
              `)}
              ${comando === 'logout' && !(data.providers || []).some(p => p.stored) && html`<div class="">Sin credenciales guardadas para retirar.</div>`}
            </div>
          `}
          ${!aplicando && interactive && comando === 'resume' && data.trash && html`
            <div class="">Papelera · ${data.scope === 'all' ? 'Todas las carpetas' : 'Carpeta actual'}</div>
            <${Button} onClick=${() => { setBusqueda(''); onAction('open-command', 'resume'); }}>Volver a sesiones<//>
            <${Input} value=${busqueda} onInput=${e => setBusqueda(e.target.value)} placeholder="Buscar en la papelera" autofocus />
            ${data.restoredPath && html`<div class="">Sesión restaurada. Puedes abrirla desde el selector de sesiones.</div>`}
            <div class="">
              ${!sesiones.length && html`<div class="">No hay sesiones en la papelera que coincidan.</div>`}
              ${sesiones.map(session => html`
                <button key=${session.path} type="button" class="" title=${session.path}
                  onClick=${() => onAction('resume', '--restore ' + JSON.stringify({ path: session.path }))}>
                  <span class="">${session.name || session.firstMessage || 'Sesión sin nombre'}</span>
                  <span class="">Restaurar · ${session.messageCount} mensajes</span>
                  <span class="">${session.cwd}</span>
                </button>
              `)}
            </div>
          `}
          ${!aplicando && interactive && comando === 'resume' && !data.trash && html`
            <${AutoFitChips}>
              <${Chip} active=${data.scope !== 'all'} onClick=${() => { setBusqueda(''); setDeleting(null); onAction('resume', '--scope current'); }}>Carpeta actual<//>
              <${Chip} active=${data.scope === 'all'} onClick=${() => { setBusqueda(''); setDeleting(null); onAction('resume', '--scope all'); }}>Todas las carpetas<//>
            <//>
            <${AutoFitChips}>
              <${Chip} active=${soloNombradas} onClick=${() => setSoloNombradas(v => !v)}>Solo con nombre<//>
              <${Chip} onClick=${cycleSessionOrder}>Orden: ${{ threaded: 'ramas', recent: 'recientes', name: 'nombre', search: 'resultados Pi' }[ordenSesiones]}<//>
              <${Chip} active=${mostrarRutas} onClick=${() => setMostrarRutas(v => !v)}>Mostrar rutas<//>
              <${Chip} onClick=${renameSession}>Renombrar selección<//>
              <${Chip} onClick=${selectDelete}>Eliminar selección<//>
              <${Chip} onClick=${() => { setBusqueda(''); setDeleting(null); setRenaming(null); onAction('resume', '--trash'); }}>Papelera<//>
            <//>
            ${deleting && html`
              <div class="">Mover a la papelera: ${deleting.name || deleting.firstMessage || deleting.id}</div>
              <div class="" title=${deleting.path}>${deleting.path}</div>
              <${Button} disabled=${deleting.path === data.actual} onClick=${() => { onAction('resume', '--delete ' + JSON.stringify({ path: deleting.path })); setDeleting(null); }}>Confirmar eliminación<//>
              <${Button} onClick=${() => setDeleting(null)}>Cancelar<//>
              ${deleting.path === data.actual && html`<div class="">La sesión actual no se puede eliminar.</div>`}
            `}
            ${data.trashPath && html`<div class="">${data.texto}<br/>${data.trashPath}</div>`}
            ${renaming && html`
              <${Input} value=${renaming.name} onInput=${e => setRenaming(value => ({ ...value, name: e.target.value }))}
                placeholder="Nombre de la sesión Pi" onKeyDown=${e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); saveName(); } }} />
              <${Button} size="sm" disabled=${!renaming.name.trim()} onClick=${saveName}>Guardar nombre<//>
              <${Button} size="sm" onClick=${() => setRenaming(null)}>Cancelar<//>
            `}
            <${Input} value=${busqueda} onInput=${e => setBusqueda(e.target.value)}
              placeholder="Buscar sesiones Pi" title="Buscar por nombre, primer mensaje o ID" autofocus />
            <${Input} value=${busquedaNativa} onInput=${e => setBusquedaNativa(e.target.value)}
              placeholder="Buscar en conversaciones completas"
              title='Búsqueda nativa Pi: palabras, "frases exactas" o re:patrón'
              onKeyDown=${e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); setBusqueda(''); setOrdenSesiones('search'); onAction('resume', '--search ' + JSON.stringify({ query: busquedaNativa, sort: ordenBusqueda })); } }} />
            <${AutoFitChips}>
              <${Chip} active=${ordenBusqueda === 'relevance'} onClick=${() => setOrdenBusqueda('relevance')}>Relevancia<//>
              <${Chip} active=${ordenBusqueda === 'recent'} onClick=${() => setOrdenBusqueda('recent')}>Recientes<//>
              <${Chip} onClick=${() => { setBusqueda(''); setOrdenSesiones('search'); onAction('resume', '--search ' + JSON.stringify({ query: busquedaNativa, sort: ordenBusqueda })); }}>Buscar con Pi<//>
              ${data.nativeSearch !== undefined && html`<${Chip} onClick=${() => { setBusqueda(''); setBusquedaNativa(''); onAction('open-command', 'resume'); }}>Quitar búsqueda<//>`}
            <//>
            ${data.nativeSearch !== undefined && html`<div class="">Resultados de Pi: ${data.nativeSearch || 'todas las conversaciones'} · ${data.searchSort === 'recent' ? 'recientes' : 'relevancia'}</div>`}
            <div class="">${sesiones.length} de ${(data.sesiones || []).length} sesiones</div>
            <div class="">
              ${!(data.sesiones || []).length && html`<div class="">Sin sesiones Pi guardadas en este workspace.</div>`}
              ${sesiones.map(s => html`
                <button key=${s.path} type="button" class=${'comando-overlay-item' + (s.path === data.actual ? ' comando-overlay-item--actual' : '')}
                  data-pi-session-path=${s.path} data-pi-session-depth=${s.treeDepth || 0}
                  onFocus=${() => setSessionFocused(s.path)} onClick=${() => onAction('resume', s.path)} title=${s.path}>
                  <span class="">${s.treeDepth ? '↳ '.repeat(Math.min(s.treeDepth, 6)) : ''}${s.name || s.firstMessage || 'Sesión sin nombre'}</span>
                  <span class="">${s.messageCount} mensajes · ${new Date(s.modified).toLocaleDateString()}</span>
                  ${mostrarRutas && html`<span class="">${s.path}</span>`}
                  ${data.scope === 'all' && html`<span class="" title=${s.cwd}>${s.cwd}</span>`}
                </button>
              `)}
            </div>
          `}
          ${!aplicando && interactive && comando === 'fork' && html`
            <${Input} value=${busqueda} onInput=${e => setBusqueda(e.target.value)} placeholder="Buscar mensaje para ramificar" autofocus />
            <div class="">
              ${!(data.messages || []).length && html`<div class="">Sin mensajes para ramificar.</div>`}
              ${(data.messages || []).filter(m => m.text.toLowerCase().includes(busqueda.toLowerCase())).map(m => html`
                <button key=${m.entryId} type="button" class="" onClick=${() => onAction('fork', m.entryId)}>
                  <span class="">${m.text}</span>
                </button>
              `)}
            </div>
          `}
          ${!aplicando && interactive && comando === 'trust' && html`
            <div class="">${data.cwd}</div>
            <div class="">Decisión guardada en Pi: ${data.decision === true ? 'de confianza' : data.decision === false ? 'sin confianza' : 'sin decisión'}</div>
            <${AutoFitChips}>
              <${Chip} active=${data.decision === true} onClick=${() => onAction('trust', 'yes')}>Confiar<//>
              <${Chip} active=${data.decision === false} onClick=${() => onAction('trust', 'no')}>No confiar<//>
              <${Chip} onClick=${() => onAction('trust', 'reset')}>Quitar decisión<//>
            <//>
          `}
          ${!aplicando && comando === 'tree' && html`
            ${branchTarget ? html`
              <div class="">¿Resumir la rama que dejas?</div>
              <div class="">Destino: ${branchTarget.preview}</div>
              ${customSummary ? html`
                <${MessageEditor} inicial="" preservarTexto=${true} filasMinimas=${6}
                  etiqueta="Resumir y cambiar de rama" nota="Pi usará el modelo de esta sesión"
                  onGuardar=${text => navigateBranch(branchTarget.id, true, text)}
                  onCancelar=${() => setCustomSummary(false)} />
              ` : html`
                <div class="">
                  <${Button} onClick=${() => navigateBranch(branchTarget.id, false)}>Sin resumen<//>
                  <${Button} onClick=${() => navigateBranch(branchTarget.id, true)}>Resumir<//>
                  <${Button} onClick=${() => setCustomSummary(true)}>Resumir con instrucciones propias<//>
                  <${Button} onClick=${() => setBranchTarget(null)}>Volver al árbol<//>
                </div>
              `}
            ` : html`
            <${AutoFitChips}>
              ${filtros.map(([id, label]) => html`
                <${Chip} active=${data.filtro === id} onClick=${() => onAction('tree', '--filter ' + id)}>${label}<//>
              `)}
            <//>
            <${AutoFitChips}>
              <${Chip} onClick=${editLabel}>Editar etiqueta<//>
              <${Chip} active=${mostrarFechas} onClick=${() => setMostrarFechas(v => !v)}>Fechas de etiquetas<//>
              <${Chip} onClick=${() => selected && setPlegadas(v => v.includes(selected.id) ? v.filter(id => id !== selected.id) : [...v, selected.id])}>Plegar / desplegar selección<//>
            <//>
            ${editandoEtiqueta && selected && html`
              <${Input} value=${etiqueta} onInput=${e => setEtiqueta(e.target.value)} placeholder="Etiqueta de la entrada (vacía para quitar)" autofocus />
              <${Button} size="sm" onClick=${() => { setEditandoEtiqueta(false); onAction('tree', '--label ' + selected.id + ' ' + JSON.stringify(etiqueta)); }}>Guardar etiqueta<//>
              <${Button} size="sm" onClick=${() => setEditandoEtiqueta(false)}>Cancelar<//>
            `}
            <div class="">
              ${data.nodos.filter(n => !(n.ancestors || []).some(id => plegadas.includes(id))).map(n => {
                const puedeRamificar = !n.actual;
                return html`
                <button type="button"
                  key=${n.id}
                  data-pi-entry-id=${n.id}
                  onFocus=${() => setNodoSeleccionado(n.id)}
                  class=${'comando-overlay-item' + (n.actual ? ' comando-overlay-item--actual' : '') + (puedeRamificar ? '' : ' comando-overlay-item--fijo')}
                  style=${{ paddingLeft: (10 + n.profundidad * 16) + 'px' }}
                  onClick=${() => {
                    if (!puedeRamificar) return;
                    if (data.skipSummaryPrompt) navigateBranch(n.id, false);
                    else { setBranchTarget(n); setCustomSummary(false); }
                  }}
                >
                  <span class="">${n.actual && html`<${Icon} name="check" size=${13}/>`}</span>
                  <span class="comando-overlay-rol--${n.rol}">${n.rol}</span>
                  <span class="">${plegadas.includes(n.id) ? '▸ ' : ''}${n.label ? `[${n.label}] ` : ''}${n.preview}${mostrarFechas && n.labelTimestamp ? ' · ' + new Date(n.labelTimestamp).toLocaleString() : ''}</span>
                </button>
              `;
              })}
            </div>
            `}
          `}
          ${!aplicando && comando === 'model' && html`
            <${AutoFitChips}>
              <${Chip} onClick=${() => onAction('model', '--refresh-current')}>Actualizar proveedor actual<//>
              <${Chip} onClick=${() => onAction('model', '--refresh')}>Actualizar todos los catálogos<//>
            <//>
            ${data.refresh && html`<div class="">${data.refresh.refreshed
              ? 'Catálogo actualizado por Pi.' : data.refresh.timedOut
                ? 'Se agotó el tiempo de actualización. Se muestran los modelos disponibles en caché.'
                : 'No se pudieron actualizar todos los catálogos. Se muestran los modelos disponibles en caché.'}
              ${(data.refresh.failedProviders || []).length ? ' Proveedores: ' + data.refresh.failedProviders.join(', ') : ''}</div>`}
            <${Input} value=${busqueda} onInput=${e => setBusqueda(e.target.value)} placeholder="Buscar modelo o proveedor" autofocus />
            <${AutoFitChips}>
              <${Chip} active=${soloFavoritos} onClick=${() => setSoloFavoritos(v => !v)}>Solo favoritos<//>
              <${Chip} onClick=${() => onAction('open-command', 'scoped-models')}>Gestionar favoritos<//>
              <${Chip} onClick=${() => onAction('open-command', 'thinking')}>Razonamiento<//>
              <${Chip} onClick=${() => onAction('open-command', 'settings')}>Configuración<//>
            <//>
            <div class="">
              ${modelos.map(m => html`
                <button type="button"
                  key=${m.id}
                  data-model-id=${m.id}
                  onFocus=${() => setModeloEnFoco(m.id)}
                  class=${'comando-overlay-item' + (m.id === data.actual ? ' comando-overlay-item--actual' : '')}
                  onClick=${() => onAction('model', m.id)}
                >
                  <span class="">${m.id === data.actual
                    ? html`<${Icon} name="check" size=${13}/>`
                    : m.favorito ? html`<${Icon} name="spark" size=${13}/>` : null}</span>
                  <span class="">${m.id}</span>
                  <span class="">${m.contextWindow ? `${m.contextWindow.toLocaleString()} contexto` : ''} · ${m.reasoning ? 'razonamiento' : 'texto'}${m.input.includes('image') ? ' · imágenes' : ''}${m.id === data.predeterminado ? ' · predeterminado' : ''}</span>
                </button>
              `)}
              ${!modelos.length && html`<div class="">No hay modelos que coincidan.</div>`}
            </div>
            ${modelos.length > 0 && html`
              <${Button} size="sm" title="Guardar el modelo enfocado en Pi para futuras sesiones (Ctrl+S)"
                onClick=${() => onAction('model-default', modelos.find(m => m.id === modeloEnFoco)?.id || modelos.find(m => m.id === data.actual)?.id || modelos[0].id)}>
                Guardar predeterminado: ${modelos.find(m => m.id === modeloEnFoco)?.name || modelos.find(m => m.id === data.actual)?.name || modelos[0].name}<//>
            `}
          `}
          ${!aplicando && comando === 'hotkeys' && html`
            <div class="">Doble Escape: ${data.doubleEscapeAction}. Atajos efectivos de Pi; algunos están reservados por el navegador.</div>
            <div class="">
              ${(data.actions || []).map(action => html`
                <div class="" key=${action.id}>
                  <span class="">${PI_ACTIONS[action.id] || action.description}</span>
                  <span class="">${[].concat(data.bindings?.[action.id] || []).join(' / ') || 'Sin asignar'} · ${PI_ACTIONS[action.id] ? 'Editor Aurora' : PI_SELECTOR_ACTIONS[action.id] || 'Pendiente de adaptar'}</span>
                </div>
              `)}
            </div>
          `}
          ${!aplicando && (comando === 'settings' || comando === 'thinking') && html`
            ${comando === 'settings' && html`
              <${AutoFitChips}>
                <${Chip} onClick=${() => onAction('open-command', 'model')}>Modelo predeterminado<//>
                <${Chip} onClick=${() => onAction('open-command', 'scoped-models')}>Razonamiento por modelo<//>
                <${Chip} onClick=${() => onAction('open-command', 'trust')}>Confianza del proyecto actual<//>
              <//>
            `}
            ${comando === 'settings' && html`<${Input} value=${busqueda} onInput=${e => setBusqueda(e.target.value)} placeholder="Buscar configuración de Pi" autofocus />`}
            <div>
              <div class="">Thinking level</div>
              <${AutoFitChips}>
                ${data.niveles.map(nivel => html`
                  <${Chip} key=${nivel} active=${nivel === data.thinkingActual} onClick=${() => onAction(comando, nivel)}>${nivel}<//>
                `)}
              <//>
              ${(data.opciones || []).filter(op => `${op.label} ${op.id}`.toLowerCase().includes(busqueda.toLowerCase())).map(op => html`
                <div key=${op.id}>
                  <div class="">${op.label}</div>
                  <${AutoFitChips}>
                    ${op.valores.map(v => html`
                      <${Chip} key=${v} active=${v === op.actual} onClick=${() => onAction('settings', `${op.id}:${v}`)}>${v}<//>
                    `)}
                  <//>
                </div>
              `)}
            </div>
          `}
          ${!aplicando && comando === 'scoped-models' && html`
            <${PiModelScope} data=${data} bindings=${bindings} onSave=${value => onAction('scoped-models', value)} />
          `}
          ${!aplicando && comando === 'resources' && html`
            <${PiResourceManager} data=${data}
              onToggle=${change => onAction('resources', change)}
              onPackage=${action => onAction('resources-package', action)}
              onReload=${() => onAction('open-command', 'reload')} />
          `}
          ${!aplicando && comando === 'copy' && copiado && html`
            <div class=""><${Icon} name="check" size=${14}/> Copiado al portapapeles</div>
          `}
          ${!aplicando && !interactive && html`
            <pre class="">${data.texto}</pre>
          `}
        </div>
        ${!interactive && html`
          <div class="">
            <${Chip} onClick=${onClose}>Cerrar<//>
          </div>
        `}
      </div>
    </div>
  `;
}
