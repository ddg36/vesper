const { h } = globalThis.preact;
const { useState, useEffect } = globalThis.preactHooks;

import { setTab, setSplitPane } from '../../../store.js';
import { userSwitcherAbierto, notifAbierto } from '../../footer/scripts/registry.js';
import { UserSwitcher } from './user-switcher.js';
import { NotifCenter } from './notif-center.js';
import { mcpApprovals, initMcpApprovals } from '../../../components/shared/mcp-approvals.js';
import { runtimeApprovals, initRuntimeApprovals } from '../../../components/shared/runtime-approvals.js';
import { loadLabCatalog } from '../../../labs/runtime/catalog.js';
import { iconButtonClass } from '../../../components/shared/iconButton.js';
import { Icon } from '../../../components/Icon.js';
import { TABS } from '../scripts/nav-tabs.js';

export function UserSwitcherMount() {

const [abierto, setAbierto] = useState(userSwitcherAbierto.value);

useEffect(() => userSwitcherAbierto.subscribe(v => setAbierto(v)), []);

if (!abierto) return null;

return h(UserSwitcher, { onClose: () => { userSwitcherAbierto.value = false; } });

}

export function NotifMount() {

const [abierto, setAbierto] = useState(notifAbierto.value);

useEffect(() => notifAbierto.subscribe(v => setAbierto(v)), []);

if (!abierto) return null;

return h(NotifCenter, { onClose: () => { notifAbierto.value = false; } });

}

// En modo split, el riel de herramientas deja de navegar el tab único y pasa
// a cambiar el contenido del panel enfocado (el que dibuja el contorno) --
// así el usuario cambia de vista sin tocar el selector flotante del panel.
export function NavBar({ tab, split, panes, focusSlot }) {
  const activeId = split ? panes[focusSlot] : tab;
  const [labApps, setLabApps] = useState([]);
  const [mcpApprovalCount, setMcpApprovalCount] = useState(mcpApprovals.value.length);
  const [runtimeApprovalCount, setRuntimeApprovalCount] = useState(runtimeApprovals.value.length);
  const approvalCount = mcpApprovalCount + runtimeApprovalCount;

  useEffect(() => {
    initMcpApprovals();
    initRuntimeApprovals();
    const offMcp = mcpApprovals.subscribe(items => setMcpApprovalCount(items.length));
    const offRuntime = runtimeApprovals.subscribe(items => setRuntimeApprovalCount(items.length));
    return () => { offMcp?.(); offRuntime?.(); };
  }, []);

  useEffect(() => {
    let alive = true;
    loadLabCatalog()
      .then(apps => { if (alive) setLabApps(apps); })
      .catch(error => console.warn('[Aurora] Labs catalog unavailable in nav', error));
    return () => { alive = false; };
  }, []);

  const navigate = tabId => split ? setSplitPane(focusSlot, tabId) : setTab(tabId);

  return h('nav', { class: 'nav-rail relative z-10 h-full flex flex-col items-stretch overflow-y-auto scrollbar-none', 'aria-label': 'Herramientas de Aurora' },
    h('button', {
      key: 'aurora-notifications',
      onClick: () => { notifAbierto.value = true; },
      class: iconButtonClass(false, 'nav-rail-button nav-rail-notif w-full flex-shrink-0'),
      title: approvalCount ? `Notificaciones de Aurora · ${approvalCount} permisos pendientes` : 'Notificaciones de Aurora',
      'aria-label': approvalCount ? `Notificaciones de Aurora, ${approvalCount} permisos pendientes` : 'Notificaciones de Aurora',
    },
      h(Icon, { name: 'aurora-lights', size: 18 }),
      approvalCount > 0 ? h('span', { class: 'nav-rail-notif-badge', 'aria-hidden': 'true' }, approvalCount > 99 ? '99+' : String(approvalCount)) : null,
    ),
    ...TABS.map(t => h('button', {
      key: t.id,
      onClick: () => navigate(t.id),
      class: iconButtonClass(activeId === t.id, 'nav-rail-button w-full flex-shrink-0'),
      title: split ? `${t.label} — panel ${focusSlot.toUpperCase()}` : t.label,
      'aria-label': t.label,
      'aria-current': activeId === t.id ? 'page' : undefined,
      'aria-pressed': activeId === t.id ? 'true' : 'false',
    }, h(Icon, { name: t.icon, size: 17 }))),
    labApps.length ? h('div', { class: 'nav-rail-experimental-group', 'aria-label': 'Experimentos de Aurora' },
      ...labApps.map(app => h('button', {
        key: `lab-${app.id}`,
        onClick: () => navigate(app.id),
        class: iconButtonClass(activeId === app.id, 'nav-rail-button is-experimental w-full flex-shrink-0'),
        title: `${app.title} — Experimental`,
        'aria-label': `${app.title} — Experimental`,
        'aria-current': activeId === app.id ? 'page' : undefined,
        'aria-pressed': activeId === app.id ? 'true' : 'false',
      }, h(Icon, { name: app.icon || 'grid', size: 17 }))),
    ) : null,
  );
}
