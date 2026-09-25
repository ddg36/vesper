import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState, useContext } from 'preact/hooks';
import { createContext } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './sidebar.css';

// Scope: collapses to a narrow icon rail; no floating mobile sheet or
// draggable rail. Context (unlike most basics): the tree is deep (Group >
// Menu > MenuItem > MenuButton) and threading `collapsed` by cloneElement
// through every level would be more fragile.
const SidebarContext = createContext({ collapsed: false, toggle: () => {} });

// On a narrow screen a rail starts collapsed, so the content keeps the room
// (Aurora's rule: rails shrink on phones). A choice this device made wins.
const narrow = () => { try { return matchMedia('(max-width: 640px)').matches; } catch { return false; } };

function readCollapsed(key: string | undefined, fallback: boolean) {
  fallback = fallback || narrow();
  if (!key) return fallback;
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? fallback : saved === '1';
  } catch {
    return fallback;
  }
}

/** `storageKey`: remember collapsed / expanded on this device (comfort
 *  only, losing it does not matter). */
export function SidebarProvider({ defaultCollapsed = false, storageKey, className = '', children }: {
  defaultCollapsed?: boolean; storageKey?: string; className?: string; children?: ComponentChildren;
}) {
  const [collapsed, setCollapsed] = useState(() => readCollapsed(storageKey, defaultCollapsed));
  const toggle = () => setCollapsed(c => {
    try { if (storageKey) localStorage.setItem(storageKey, c ? '0' : '1'); } catch {}
    return !c;
  });
  return <SidebarContext.Provider value={{ collapsed, toggle }}>
      <div class={['vesper-sidebar-provider', className].filter(Boolean).join(' ')}>{children}</div>
    </SidebarContext.Provider>;
}

/** For parts that change when collapsed (a full button vs. an icon). */
export function useSidebar() {
  return useContext(SidebarContext);
}

export function Sidebar({ className = '', children }) {
  const { collapsed } = useContext(SidebarContext);
  return <aside class={['vesper-sidebar', collapsed && 'is-collapsed', className].filter(Boolean).join(' ')}>{children}</aside>;
}

export function SidebarTrigger({ className = '' }) {
  const { collapsed, toggle } = useContext(SidebarContext);
  return <button type="button" class={['vesper-sidebar-trigger', className].filter(Boolean).join(' ')} onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
      <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={14}  />
    </button>;
}

/** Collapsed, the header keeps only what fits the rail: its trigger. */
export function SidebarHeader({ children }) { return <div class="vesper-sidebar-header">{children}</div>; }

export function SidebarFooter({ children }) { return <div class="vesper-sidebar-footer">{children}</div>; }

export function SidebarContent({ children }) { return <div class="vesper-sidebar-content">{children}</div>; }

export function SidebarGroup({ children }) { return <div class="vesper-sidebar-group">{children}</div>; }

export function SidebarGroupLabel({ children }) {
  const { collapsed } = useContext(SidebarContext);
  if (collapsed) return null;
  return <div class="vesper-sidebar-group-label">{children}</div>;
}

export function SidebarMenu({ children }) { return <ul class="vesper-sidebar-menu">{children}</ul>; }

export function SidebarMenuItem({ children }) { return <li class="vesper-sidebar-menu-item">{children}</li>; }

/** One row. `description` is a second, dimmer line; `title` the tooltip
 *  (collapsed, the label is the tooltip when none is given). */
export function SidebarMenuButton({ icon, active, onClick, description, title, children }: {
  icon?: string; active?: boolean; onClick?: () => void; description?: ComponentChildren; title?: string; children?: ComponentChildren;
}) {
  const { collapsed } = useContext(SidebarContext);
  const cls = ['vesper-sidebar-menu-btn', active && 'is-active'].filter(Boolean).join(' ');
  const label = typeof children === 'string' ? children : undefined;
  // Collapsed, with no icon, the label's initial stands in.
  return <button type="button" class={cls} onClick={onClick} title={title ?? (collapsed ? label : undefined)} aria-current={active ? 'true' : undefined}>
      {icon ? <Icon name={icon} size={15} class="vesper-sidebar-menu-icon"  />
        : collapsed && label && <span class="vesper-sidebar-menu-initial">{label.charAt(0)}</span>}
      {!collapsed && (
        <span class="vesper-sidebar-menu-text">
          <span class="vesper-sidebar-menu-label">{children}</span>
          {description && <span class="vesper-sidebar-menu-description">{description}</span>}
        </span>
      )}
    </button>
  ;
}

/** Buttons for one row (rename, pin...), next to its MenuButton inside the
 *  same MenuItem: shown on hover / focus, hidden when collapsed. A sibling,
 *  not a child, so no button sits inside another. */
export function SidebarMenuActions({ children }) {
  const { collapsed } = useContext(SidebarContext);
  if (collapsed) return null;
  return <div class="vesper-sidebar-menu-actions">{children}</div>;
}

export function SidebarMenuAction({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return <button type="button" class="vesper-sidebar-menu-action" onClick={onClick} title={label} aria-label={label}>
      <Icon name={icon} size={14} />
    </button>;
}
