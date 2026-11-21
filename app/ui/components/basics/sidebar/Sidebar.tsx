import { h } from 'preact';
import type { ComponentChildren } from 'preact';
import { useState, useContext, useEffect, useRef } from 'preact/hooks';
import { createContext } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './sidebar.css';

// Scope: collapses to a narrow icon rail; no floating mobile sheet or
// draggable rail. Context (unlike most basics): the tree is deep (Group >
// Menu > MenuItem > MenuButton) and threading `collapsed` by cloneElement
// through every level would be more fragile.
const SidebarContext = createContext({
  collapsed: false, compact: false, overlayOpen: false,
  toggle: () => {}, dismiss: () => {},
});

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
export function SidebarProvider({ defaultCollapsed = false, storageKey, compactAt, className = '', children }: {
  defaultCollapsed?: boolean;
  storageKey?: string;
  /** Switch to an icon rail plus an overlay at this container width.
   *  Uses ResizeObserver, not the viewport, so split browser panes work. */
  compactAt?: number;
  className?: string;
  children?: ComponentChildren;
}) {
  const [savedCollapsed, setSavedCollapsed] = useState(() => readCollapsed(storageKey, defaultCollapsed));
  const [compact, setCompact] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const provider = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = provider.current;
    if (!el || compactAt === undefined) return;
    const update = () => {
      const narrow = el.clientWidth < compactAt;
      setCompact(narrow);
      if (!narrow) setOverlayOpen(false);
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    update();
    return () => observer.disconnect();
  }, [compactAt]);
  const collapsed = compact ? !overlayOpen : savedCollapsed;
  const toggle = () => {
    if (compact) {
      setOverlayOpen(open => !open);
    } else {
      setSavedCollapsed(c => {
        try { if (storageKey) localStorage.setItem(storageKey, c ? '0' : '1'); } catch {}
        return !c;
      });
    }
  };
  const dismiss = () => { if (compact) setOverlayOpen(false); };
  return <SidebarContext.Provider value={{ collapsed, compact, overlayOpen, toggle, dismiss }}>
      <div ref={provider} data-compact={compact ? '' : undefined}
        data-overlay-open={compact && overlayOpen ? '' : undefined}
        class={['vesper-sidebar-provider', className].filter(Boolean).join(' ')}>
        {children}
        {compact && overlayOpen && (
          <button type="button" class="vesper-sidebar-overlay-scrim"
            title="Cerrar historial" aria-label="Cerrar historial" onClick={dismiss} />
        )}
      </div>
    </SidebarContext.Provider>;
}

/** For parts that change when collapsed (a full button vs. an icon). */
export function useSidebar() {
  return useContext(SidebarContext);
}

/** `variant`: layout style (classic, minimal, floating, bottom, settings).
 *  `logo`: header logo style (text, icon, initial, none). */
export function Sidebar({ variant = 'classic', logo = 'text', className = '', children }: {
  variant?: 'classic' | 'minimal' | 'floating' | 'bottom' | 'settings';
  logo?: 'text' | 'icon' | 'initial' | 'none';
  className?: string;
  children?: ComponentChildren;
}) {
  const { collapsed } = useContext(SidebarContext);
  const cls = ['vesper-sidebar',
    collapsed && 'is-collapsed',
    `is-${variant}`,
    className
  ].filter(Boolean).join(' ');
  return <aside class={cls}>{children}</aside>;
}

/** Header with logo variant. `logo` controls what shows when collapsed. */
export function SidebarHeader({ logo = 'text', children }: {
  logo?: 'text' | 'icon' | 'initial' | 'none';
  children?: ComponentChildren;
}) {
  const { collapsed } = useContext(SidebarContext);
  
  // Logo element based on variant
  const logoEl = () => {
    if (logo === 'none') return null;
    if (logo === 'icon') return <Icon name="vesper" size={16} class="vesper-sidebar-logo-icon" />;
    if (logo === 'initial') return <span class="vesper-sidebar-logo-initial">v</span>;
    // text
    return <strong class="vesper-sidebar-logo-text">vesper</strong>;
  };
  
  return <div class={['vesper-sidebar-header', collapsed && 'is-collapsed'].filter(Boolean).join(' ')}>
    {logoEl()}
    {children}
  </div>;
}

export function SidebarTrigger({ className = '' }) {
  const { collapsed, toggle } = useContext(SidebarContext);
  return <button type="button" class={['vesper-sidebar-trigger', className].filter(Boolean).join(' ')} onClick={toggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
      <Icon name={collapsed ? 'sidebarExpand' : 'sidebarCollapse'} size={14}  />
    </button>;
}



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

/** Nested options within an existing navigation item, not a second sidebar. */
export function SidebarSubMenu({ children, label }: { children?: ComponentChildren; label?: string }) {
  const { collapsed } = useSidebar();
  if (collapsed) return null;
  return <ul class="vesper-sidebar-submenu" aria-label={label}>{children}</ul>;
}

export function SidebarSubMenuButton({ active, onClick, children }: {
  active?: boolean; onClick?: () => void; children?: ComponentChildren;
}) {
  return <li class="vesper-sidebar-submenu-item">
    <button type="button" class={['vesper-sidebar-submenu-btn', active && 'is-active'].filter(Boolean).join(' ')}
      aria-current={active ? 'page' : undefined} onClick={onClick}>{children}</button>
  </li>;
}


/** One row. `description` is a second, dimmer line; `title` the tooltip
 *  (collapsed, the label is the tooltip when none is given). */
export function SidebarMenuButton({ icon, active, onClick, description, title, expanded, children }: {
  icon?: string; active?: boolean; onClick?: () => void; description?: ComponentChildren; title?: string; expanded?: boolean; children?: ComponentChildren;
}) {
  const { collapsed } = useContext(SidebarContext);
  const cls = ['vesper-sidebar-menu-btn', active && 'is-active'].filter(Boolean).join(' ');
  const label = typeof children === 'string' ? children : undefined;
  // Collapsed, with no icon, the label's initial stands in.
  return <button type="button" class={cls} onClick={onClick} title={title ?? (collapsed ? label : undefined)} aria-current={active ? 'page' : undefined} aria-expanded={expanded === undefined ? undefined : expanded}>
      {icon ? <Icon name={icon} size={15} class="vesper-sidebar-menu-icon"  />
        : collapsed && label && <span class="vesper-sidebar-menu-initial">{label.charAt(0)}</span>}
      {!collapsed && (
        <span class="vesper-sidebar-menu-text">
          <span class="vesper-sidebar-menu-label">{children}</span>
          {description && <span class="vesper-sidebar-menu-description">{description}</span>}
        </span>
      )}
      {!collapsed && expanded !== undefined && <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={13} class="vesper-sidebar-menu-chevron" />}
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
