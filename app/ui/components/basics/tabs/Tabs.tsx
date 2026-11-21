import { h, createContext } from 'preact';
import type { ComponentChildren } from 'preact';
import { useContext, useId, useRef, useState } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.tsx';
import './tabs.css';

// Triggers and panels find their Tabs through context, so they work inside
// any wrapper component and nested Tabs never answer to the outer one.
type TabsState = { current: unknown; select: (value: unknown) => void; id: string; orientation: 'horizontal' | 'vertical' };

const TabsContext = createContext<TabsState | null>(null);

const useTabs = () => {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs parts must be inside <Tabs>');
  return ctx;
};

const slug = (value: unknown) => String(value).replace(/[^\w-]/g, '_');

// orientation: 'vertical' stacks the tabs in a column (a rail of icons).
// edge (vertical): the side of the active tab that carries the accent mark,
// the rail's outer edge: 'start' for a rail on the left, 'end' on the right.
export function Tabs({ value, defaultValue, onValueChange, orientation = 'horizontal', edge = 'start', className = '', children }: {
  value?: unknown; defaultValue?: unknown; onValueChange?: (value: any) => void; orientation?: 'horizontal' | 'vertical'; edge?: 'start' | 'end'; className?: string; children?: ComponentChildren;
}) {
  const [internal, setInternal] = useState(defaultValue ?? null);
  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  const select = (next: unknown) => {
    if (!controlled) setInternal(next);
    onValueChange?.(next);
  };
  const id = useId();
  return (
    <TabsContext.Provider value={{ current, select, id, orientation }}>
      <div class={['vesper-tabs', className].filter(Boolean).join(' ')} data-orientation={orientation} data-edge={orientation === 'vertical' ? edge : undefined}>{children}</div>
    </TabsContext.Provider>
  );
}

/** Arrow keys, Home and End move between the enabled tabs of this list
 *  and select them (a roving tabindex: only the selected tab is in the
 *  page's Tab order). */
function onListKey(e: KeyboardEvent) {
  const list = e.currentTarget as HTMLElement;
  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]:not([aria-disabled="true"])')].filter(t => t.closest('[role="tablist"]') === list);
  const at = tabs.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  const next = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: tabs.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  const tab = tabs[(next + tabs.length) % tabs.length];
  tab.focus();
  tab.click();
}

export type TabsListVariant = 
  | 'default' 
  | 'underline' 
  | 'pill' 
  | 'ghost' 
  | 'minimal' 
  | 'enclosed' 
  | 'soft' 
  | 'topbar' 
  | 'secondary' 
  | 'segmented' 
  | 'line' 
  | 'floating';

export type TabsSize = 'sm' | 'md' | 'lg';

export function TabsList({ 
  variant = 'default', 
  size = 'md',
  fullWidth = false,
  className = '', 
  children 
}: { 
  variant?: TabsListVariant; 
  size?: TabsSize;
  fullWidth?: boolean;
  className?: string; 
  children?: ComponentChildren 
}) {
  const { orientation } = useTabs();
  const listRef = useRef<HTMLDivElement>(null);
  useWheelHorizontalScroll(orientation === 'horizontal' ? listRef : { current: null } as any);
  return (
    <div 
      ref={listRef}
      class={['vesper-tabs-list', `is-${variant}`, `is-${size}`, fullWidth && 'is-full', className].filter(Boolean).join(' ')} 
      role="tablist" 
      data-variant={variant} 
      data-size={size}
      aria-orientation={orientation} 
      onKeyDown={onListKey}
    >
      {children}
    </div>
  );
}

// A div, not a button: a trigger may hold its own controls (close, edit).
// icon: drawn before the children; with no children it is an icon-only tab
// (a rail) and `label` is its name, on hover and for screen readers.
export function TabsTrigger({ 
  value, 
  disabled, 
  icon, 
  label, 
  count,
  badge,
  className = '', 
  children 
}: {
  value: unknown; 
  disabled?: boolean; 
  icon?: string; 
  label?: string; 
  count?: number | string;
  badge?: string;
  className?: string; 
  children?: ComponentChildren;
}) {
  const iconOnly = Boolean(icon) && (children == null || children === false);
  const { current, select, id } = useTabs();
  const active = current === value;
  const choose = () => { if (!disabled) select(value); };
  const showCount = count !== undefined;
  return (
    <div
      role="tab"
      id={`${id}-tab-${slug(value)}`}
      aria-controls={`${id}-panel-${slug(value)}`}
      aria-selected={active ? 'true' : 'false'}
      aria-disabled={disabled ? 'true' : undefined}
      aria-label={label}
      title={label}
      tabIndex={disabled ? undefined : active ? 0 : -1}
      class={['vesper-tabs-trigger', active && 'is-active', iconOnly && 'is-icon', showCount && 'has-count', className].filter(Boolean).join(' ')}
      onClick={choose}
      onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) { e.preventDefault(); choose(); } }}
    >
      {icon && <Icon name={icon} size={16} />}
      {children}
      {showCount && <span class="vesper-tabs-count">{count}</span>}
      {badge && <span class="vesper-tabs-badge">{badge}</span>}
    </div>
  );
}

/** Unmounted while inactive, unless `forceMount`: then it stays mounted and
 *  hidden, keeping its state (a form, a scroll position, a terminal). */
export function TabsContent({ value, forceMount = false, className = '', children }: {
  value: unknown; forceMount?: boolean; className?: string; children?: ComponentChildren;
}) {
  const { current, id } = useTabs();
  const active = current === value;
  if (!active && !forceMount) return null;
  return (
    <div role="tabpanel" id={`${id}-panel-${slug(value)}`} aria-labelledby={`${id}-tab-${slug(value)}`} hidden={!active}
      class={['vesper-tabs-content', className].filter(Boolean).join(' ')}>
      {children}
    </div>
  );
}
