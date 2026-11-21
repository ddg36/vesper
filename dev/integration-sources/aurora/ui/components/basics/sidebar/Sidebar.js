const { html } = globalThis;
const { useState, useContext } = globalThis.preactHooks;
const { createContext } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// Alcance acotado: colapsa a angosto (con solo íconos), no el modo
// "sheet flotante en mobile" ni el rail arrastrable de shadcn -- el 90%
// del uso real es esto. Acá SÍ usamos Context (a diferencia del resto de
// basics/): el árbol de Sidebar es hondo (Group > Menu > MenuItem >
// MenuButton) y pasar `collapsed` a mano en cada nivel por cloneElement
// sería más frágil que el resto de los casos ya resueltos sin Context.
const SidebarContext = createContext({ collapsed: false, toggle: () => {} });

export function SidebarProvider({ defaultCollapsed = false, children }) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  return html`
    <${SidebarContext.Provider} value=${{ collapsed, toggle: () => setCollapsed(c => !c) }}>
      <div class="au-sidebar-provider">${children}<//>
    <//>
  `;
}

export function Sidebar({ className = '', children }) {
  const { collapsed } = useContext(SidebarContext);
  return html`<aside class=${['au-sidebar', collapsed && 'is-collapsed', className].filter(Boolean).join(' ')}>${children}</aside>`;
}

export function SidebarTrigger({ className = '' }) {
  const { collapsed, toggle } = useContext(SidebarContext);
  return html`
    <button type="button" class=${['au-sidebar-trigger', className].filter(Boolean).join(' ')} onClick=${toggle} aria-label=${collapsed ? 'Expandir barra lateral' : 'Colapsar barra lateral'}>
      <${Icon} name=${collapsed ? 'chevronRight' : 'chevronLeft'} size=${14} />
    </button>
  `;
}

export function SidebarHeader({ children }) { return html`<div class="au-sidebar-header">${children}</div>`; }
export function SidebarFooter({ children }) { return html`<div class="au-sidebar-footer">${children}</div>`; }
export function SidebarContent({ children }) { return html`<div class="au-sidebar-content">${children}</div>`; }
export function SidebarGroup({ children }) { return html`<div class="au-sidebar-group">${children}</div>`; }

export function SidebarGroupLabel({ children }) {
  const { collapsed } = useContext(SidebarContext);
  if (collapsed) return null;
  return html`<div class="au-sidebar-group-label">${children}</div>`;
}

export function SidebarMenu({ children }) { return html`<ul class="au-sidebar-menu">${children}</ul>`; }
export function SidebarMenuItem({ children }) { return html`<li>${children}</li>`; }

export function SidebarMenuButton({ icon, active, onClick, children }) {
  const { collapsed } = useContext(SidebarContext);
  const cls = ['au-sidebar-menu-btn', active && 'is-active'].filter(Boolean).join(' ');
  return html`
    <button type="button" class=${cls} onClick=${onClick} title=${collapsed ? undefined : undefined}>
      ${icon && html`<${Icon} name=${icon} size=${15} class="au-sidebar-menu-icon" />`}
      ${!collapsed && html`<span class="au-sidebar-menu-label">${children}<//>`}
    </button>
  `;
}


const ITEMS = [
  { icon: 'grid', label: 'Panel' },
  { icon: 'check', label: 'Tareas' },
  { icon: 'bookmark', label: 'Guardados' },
];

export function Demo() {
  const [active, setActive] = useState('Panel');

  return html`
    <${SidebarProvider}>
      <div class="au-sidebar-demo-shell">
        <${Sidebar}>
          <${SidebarHeader}>
            <strong class="au-sidebar-demo-logo">Aurora<//>
            <${SidebarTrigger} />
          <//>
          <${SidebarContent}>
            <${SidebarGroup}>
              <${SidebarGroupLabel}>Navegación<//>
              <${SidebarMenu}>
                ${ITEMS.map(it => html`
                  <${SidebarMenuItem} key=${it.label}>
                    <${SidebarMenuButton} icon=${it.icon} active=${active === it.label} onClick=${() => setActive(it.label)}>${it.label}<//>
                  <//>
                `)}
              <//>
            <//>
          <//>
          <${SidebarFooter}>
            <${SidebarMenuButton} icon="close">Salir<//>
          <//>
        <//>
        <div class="au-sidebar-demo-main">Contenido: <strong>${active}<//><//>
      </div>
    <//>
  `;
}
