const html = (...args) => globalThis.html(...args);
const { useEffect, useRef, useState } = globalThis.preactHooks;

// IconTabs (delega overflow/scroll/teclado en AuroraSlider) se deja tal
// cual: es un primitivo compartido en toda Aurora, no específico de Home --
// reemplazarlo por basics/Tabs significaría reimplementar ese overflow
// desde cero. El resto del chrome sí se compone con basics/.
import { Icon, IconTabs } from '../../../components/index.js?v=v1-home-control-center-shell';
import { HomeContextToolbar } from './context-toolbar.js?v=v1-home-context-toolbar';
import { HomeEditor } from './home-editor.js?v=v1-home-editor-phase10';
import { SessionProfiles } from '../../../components/home/session-profiles.js?v=v3-workspace-flat';
import { Button } from '../../../components/basics/button/Button.js';
import { ButtonGroup } from '../../../components/basics/button-group/ButtonGroup.js';
import { Badge } from '../../../components/basics/badge/Badge.js';
import { ItemMedia } from '../../../components/basics/item/Item.js';
import { NativeSelect } from '../../../components/basics/native-select/NativeSelect.js';
import { Alert, AlertDescription } from '../../../components/basics/alert/Alert.js';
import { DropdownMenuItem, DropdownMenuSeparator } from '../../../components/basics/dropdown-menu/DropdownMenu.js';

function clampMenu(x, y) {
  const width = 220;
  const height = 300;
  return {
    x: Math.max(8, Math.min(Number(x) || 0, Math.max(8, globalThis.innerWidth - width - 8))),
    y: Math.max(8, Math.min(Number(y) || 0, Math.max(8, globalThis.innerHeight - height - 8))),
  };
}

export function HomeShell({
  modules = [], editorModules = [], homeState = {}, activeId = 'search', online = false, version = '', notice = '',
  editMode = false, onToggleEdit = () => {}, onReorderModule = () => {}, onNudgeModule = () => {},
  onTogglePinned = () => {}, onToggleVisible = () => {}, onOpenStrategy = () => {}, onResetLayout = () => {},
  onPrimaryOpen = () => {}, onActivate = () => {}, onOpenTab = () => {}, onNewInstance = () => {}, onDuplicateInstance = () => {},
  onCloseInstance = () => {}, onFocusInstance = () => {}, onCleanupInstances = () => {},
  activeInstance = null, activeInstances = [], moduleIndicators = {}, activityItems = [], contextToolbar = null, onDismissNotice = () => {},
  onOpenActivity = () => {}, onOpenActivityTab = () => {}, children,
  profiles = [], browserTabs = [], extension = null, onCreateProfile = () => {}, onActivateProfile = () => {}, onDeleteProfile = () => {},
}) {
  const [menu, setMenu] = useState(null);
  const rootRef = useRef(null);
  const active = modules.find(module => module.id === activeId) || modules[0] || null;
  const pinned = new Set(homeState.pinnedModules || []);

  useEffect(() => {
    const onKey = event => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        if (menu) {
          event.preventDefault();
          setMenu(null);
          return;
        }
        if (editMode) {
          event.preventDefault();
          onToggleEdit(false);
          return;
        }
      }
      if (editMode || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const index = Number(event.key) - 1;
      const module = modules[index];
      if (!module) return;
      event.preventDefault();
      // Alt+n is intentionally always an internal Home switch, regardless of click strategy.
      onActivate(module.id);
    };
    const close = event => {
      if (!menu) return;
      if (event.target?.closest?.('.home-cc-context-menu')) return;
      setMenu(null);
    };
    globalThis.addEventListener?.('keydown', onKey);
    globalThis.addEventListener?.('pointerdown', close);
    return () => {
      globalThis.removeEventListener?.('keydown', onKey);
      globalThis.removeEventListener?.('pointerdown', close);
    };
  }, [editMode, menu, modules, onActivate, onToggleEdit]);

  const activate = (event, module) => {
    if (editMode) return;
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();
      onOpenTab(module.id, { background: false, newInstance: module.capabilities?.multipleInstances === true });
      return;
    }
    onPrimaryOpen(module.id);
  };

  const aux = (event, module) => {
    if (editMode || event.button !== 1) return;
    event.preventDefault();
    onOpenTab(module.id, { background: true, newInstance: module.capabilities?.multipleInstances === true });
  };

  const context = (event, module) => {
    if (editMode) return;
    event.preventDefault();
    const point = clampMenu(event.clientX, event.clientY);
    setMenu({ ...point, module });
  };

  return html`
    <main class=${`${editMode ? 'is-editing' : ''}`} ref=${rootRef} data-module=${active?.id || ''}>
      <header class="flex items-center justify-between gap-3 px-3 py-2" aria-label="Contexto de Aurora">
        <div class="flex items-center gap-2">
          <${ItemMedia} icon="aurora" className="w-[26px] h-[26px]" />
          <span class="flex items-baseline gap-1"><strong class="text-[13px]" style="color:var(--aurora-text);">Aurora<//><small class="text-[10px]" style="color:var(--aurora-text-dim);">Workspace<//><//>
        </div>
        <div class="flex items-center gap-2">
          ${editMode && html`<${Badge} variant="outline"><${Icon} name="edit" size=${10}/> Editando Home<//>`}
          ${version && html`<${Badge} variant="outline">v${version}<//>`}
          <${Badge} variant=${online ? 'secondary' : 'destructive'}>${online ? 'Disponible' : 'Sin conexión'}<//>
          <${Button} variant="ghost" size="sm" iconOnly icon="settings" title="Ajustes" aria-label="Ajustes" onClick=${() => globalThis.dispatchEvent?.(new CustomEvent('AURORA_HOME_OPEN_SETTINGS'))} />
        </div>
      </header>

      <nav class="flex items-center gap-1 px-2" aria-label="Módulos de Home">
        <${IconTabs}
          ariaLabel="Módulos de Home"
          previousLabel="Módulo anterior"
          nextLabel="Módulo siguiente"
          items=${modules}
          activeId=${active?.id}
          getId=${module => module.id}
          getLabel=${module => module.title}
          getIcon=${module => module.icon}
          getTitle=${(module, index) => editMode ? `${module.title} · edita el orden abajo` : `${module.title} · Alt+${index + 1}`}
          isPinned=${module => pinned.has(module.id)}
          getBadge=${module => moduleIndicators?.[module.id] || null}
          onSelect=${(id, module, event) => activate(event || {}, module)}
          onAuxClick=${(event, module) => aux(event, module)}
          onContextMenu=${(event, module) => context(event, module)}
        />
        <${Button}
          variant="ghost" size="sm" iconOnly
          active=${editMode}
          icon=${editMode ? 'check' : 'edit'}
          title=${editMode ? 'Terminar edición' : 'Editar Home'}
          aria-label=${editMode ? 'Terminar edición de Home' : 'Editar Home'}
          aria-pressed=${editMode}
          onClick=${() => onToggleEdit(!editMode)}
        />
      </nav>

      ${!editMode && html`<${SessionProfiles}
        profiles=${profiles}
        tabs=${browserTabs}
        extension=${extension}
        onCreate=${onCreateProfile}
        onActivate=${onActivateProfile}
        onDelete=${onDeleteProfile}
      />`}

      ${!editMode && html`
        <div class="flex items-center justify-between gap-3 px-3 py-2 flex-wrap">
          <div class="flex items-center gap-2">
            ${active && html`<${Icon} name=${active.icon} size=${14}/>`}
            <span><strong class="text-[12px]" style="color:var(--aurora-text);">${active?.title || 'Home'}<//><small class="text-[10px] ml-1" style="color:var(--aurora-text-dim);">${active?.metadata?.detail || ''}<//><//>
            ${activeInstance?.id && active?.capabilities?.multipleInstances && html`
              <label class="flex items-center gap-1 text-[11px]" style="color:var(--aurora-text-dim);" title="Instancia activa">
                <span>Instancia</span>
                <${NativeSelect} value=${activeInstance.id} onChange=${event => onFocusInstance(event.target.value)}>
                  ${activeInstances.map((item, index) => html`
                    <option key=${item.id} value=${item.id}>${index + 1} · ${item.id.split(':').at(-1).slice(0, 7)}${item.status === 'background' ? ' · bg' : ''}</option>
                  `)}
                <//>
              </label>
            `}
          </div>
          <div class="flex items-center gap-2">
            <${HomeContextToolbar} descriptor=${contextToolbar}/>
            <${ButtonGroup}>
              ${active?.capabilities?.multipleInstances && activeInstance?.id && html`
                <${Button} variant="outline" size="sm" onClick=${() => onDuplicateInstance(active.id)}>Duplicar<//>
                <${Button} variant="outline" size="sm" onClick=${() => onCloseInstance(activeInstance.id)}>Cerrar<//>
              `}
              <${Button} variant="outline" size="sm" title="Cierra instancias suspendidas o en segundo plano del módulo activo" onClick=${() => onCleanupInstances(active?.id)}>Limpiar instancias<//>
              ${active?.capabilities?.openInTab && html`
                <${Button} variant="outline" size="sm" onClick=${() => onOpenTab(active.id, { background: false, newInstance: false })}>Abrir aparte<//>
              `}
            <//>
          </div>
        </div>
      `}

      ${!editMode && activityItems.length > 0 && html`
        <aside class="flex items-center gap-2 px-3 py-1.5 flex-wrap" aria-label="Trabajo activo">
          <span class="flex items-center gap-1 text-[10px]" style="color:var(--aurora-text-dim);"><i></i>En curso<//>
          <div class="flex items-center gap-1.5 flex-wrap">
            ${activityItems.map(item => html`
              <${Button}
                key=${item.id}
                variant="outline" size="sm"
                icon=${item.icon || 'activity'}
                title=${item.detail || item.title}
                onClick=${() => onOpenActivity(item)}
                onAuxClick=${event => { if (event.button === 1) { event.preventDefault(); onOpenActivityTab(item, true); } }}
              >${item.title}<//>
            `)}
          </div>
        </aside>
      `}

      ${notice && html`
        <div class="px-3 py-1">
          <${Alert} tone="ok" icon="info" onDismiss=${onDismissNotice}>
            <${AlertDescription}>${notice}<//>
          <//>
        </div>
      `}

      <section class="flex-1 min-h-0" aria-live="polite">
        <div class=${`${editMode ? 'is-hidden' : ''}`} aria-hidden=${editMode ? 'true' : null}>${children}</div>
        ${editMode && html`
          <div class="">
            <${HomeEditor}
              modules=${editorModules}
              state=${homeState}
              onReorder=${onReorderModule}
              onNudge=${onNudgeModule}
              onTogglePinned=${onTogglePinned}
              onToggleVisible=${onToggleVisible}
              onOpenStrategy=${onOpenStrategy}
              onReset=${onResetLayout}
              onDone=${() => onToggleEdit(false)}
            />
          </div>
        `}
      </section>

      ${menu && html`
        <div class="au-dropdown-menu-content home-cc-context-menu" style=${`position:fixed;left:${menu.x}px;top:${menu.y}px;`} role="menu">
          <${DropdownMenuItem} onClick=${() => { onActivate(menu.module.id); setMenu(null); }}>Abrir aquí<//>
          <${DropdownMenuItem} onClick=${() => { onOpenTab(menu.module.id, { background: false, newInstance: false }); setMenu(null); }}>Abrir en nueva tab<//>
          <${DropdownMenuItem} onClick=${() => { onOpenTab(menu.module.id, { background: true, newInstance: false }); setMenu(null); }}>Abrir en segundo plano<//>
          ${menu.module.capabilities?.multipleInstances && html`
            <${DropdownMenuSeparator} />
            <${DropdownMenuItem} onClick=${() => { onNewInstance(menu.module.id); setMenu(null); }}>Nueva instancia<//>
            <${DropdownMenuItem} onClick=${() => { onDuplicateInstance(menu.module.id); setMenu(null); }}>Duplicar vista<//>
            ${activeInstance?.moduleId === menu.module.id && html`<${DropdownMenuItem} danger onClick=${() => { onCloseInstance(activeInstance.id); setMenu(null); }}>Cerrar instancia actual<//>`}
          `}
          <${DropdownMenuSeparator} />
          <${DropdownMenuItem} onClick=${() => { onTogglePinned(menu.module.id, !pinned.has(menu.module.id)); setMenu(null); }}>${pinned.has(menu.module.id) ? 'Desfijar módulo' : 'Fijar módulo'}<//>
          <${DropdownMenuItem} onClick=${() => { onToggleVisible(menu.module.id, false); setMenu(null); }}>Ocultar de Home<//>
          <${DropdownMenuItem} onClick=${() => { onToggleEdit(true); setMenu(null); }}>Editar Home…<//>
        </div>
      `}
    </main>
  `;
}

export default HomeShell;
