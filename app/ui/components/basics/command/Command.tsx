import { h } from 'preact';
import { useState, useContext, useMemo } from 'preact/hooks';
import { createContext } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './command.css';

// Deep tree (Group > Item) + needs to coordinate keyboard (up/down/
// enter) across all visible items at once -- Context, same case
// as Sidebar.
type CommandContextValue = {
  query: string;
  setQuery: (query: string) => void;
  activeValue: string | null;
  onSelect: (value: string) => void;
  visibleCount: number;
  onKeyDown?: (event: KeyboardEvent) => void;
};
const CommandContext = createContext<CommandContextValue>({
  query: '', setQuery: () => {}, activeValue: null, onSelect: () => {}, visibleCount: 0,
});

function collectItems(node, out) {
  if (node == null || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach(n => collectItems(n, out)); return; }
  if (node.type === CommandItem) { out.push({ value: node.props.value, keywords: node.props.keywords, label: node.props.children, always: node.props.always }); return; }
  if (node.props?.children != null) collectItems(node.props.children, out);
}

// `always`: an item the caller already chose for this query (a search result).
function matches(item, query) {
  if (!query || item.always) return true;
  const q = query.toLowerCase();
  const text = [item.value, item.keywords, typeof item.label === 'string' ? item.label : ''].filter(Boolean).join(' ').toLowerCase();
  return text.includes(q);
}

/** onQueryChange: the typed text, for callers that look things up themselves. */
export function Command({ onSelect, onQueryChange, className = '', children }: { onSelect?: (value: string) => void; onQueryChange?: (query: string) => void; className?: string; children?: any }) {
  const [query, setQueryState] = useState('');
  const setQuery = (q: string) => { setQueryState(q); setActiveIndex(0); onQueryChange?.(q); };
  const [activeIndex, setActiveIndex] = useState(0);

  const allItems = useMemo(() => { const out = []; collectItems(children, out); return out; }, [children]);
  const visibleItems = useMemo(() => allItems.filter(it => matches(it, query)), [allItems, query]);
  const activeValue = visibleItems[activeIndex]?.value ?? null;

  function handleSelect(value) { onSelect?.(value); }

  function onKeyDown(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIndex(i => Math.min(visibleItems.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActiveIndex(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (activeValue != null) handleSelect(activeValue); }
  }

  return <CommandContext.Provider value={{ query, setQuery, activeValue, onSelect: handleSelect, visibleCount: visibleItems.length, onKeyDown }}>
      <div class={['vesper-command', className].filter(Boolean).join(' ')} onKeyDown={onKeyDown}>{children}</div>
    </CommandContext.Provider>;
}

export function CommandInput({ placeholder = 'Search...' }: { placeholder?: string }) {
  const { query, setQuery } = useContext(CommandContext);
  return <div class="vesper-command-input-wrap">
      <Icon name="search" size={14} class="vesper-command-input-icon"  />
      <input class="vesper-command-input" placeholder={placeholder} value={query} onInput={e => setQuery(e.currentTarget.value)} autofocus />
    </div>;
}

export function CommandList({ children }) { return <div class="vesper-command-list">{children}</div>; }

export function CommandEmpty({ children }) {
  const { visibleCount } = useContext(CommandContext);
  if (visibleCount > 0) return null;
  return <div class="vesper-command-empty">{children}</div>;
}

export function CommandGroup({ heading, children }) {
  return <div class="vesper-command-group">
      {heading && <div class="vesper-command-group-heading">{heading}</div>}
      {children}
    </div>
  ;
}

export function CommandSeparator() { return <div class="vesper-command-separator"></div>; }

export function CommandItem({ value, keywords, icon, disabled, always, children }: { value: string; keywords?: string; icon?: string; disabled?: boolean; always?: boolean; children?: any }) {
  const { query, activeValue, onSelect } = useContext(CommandContext);
  const item = { value, keywords, label: children, always };
  if (!matches(item, query)) return null;
  const active = activeValue === value;
  return <div
      class={['vesper-command-item', active && 'is-active'].filter(Boolean).join(' ')}
      role="option"
      aria-disabled={disabled ? 'true' : undefined}
      onMouseDown={e => { e.preventDefault(); if (!disabled) onSelect(value); }}
    >
      {icon && <Icon name={icon} size={14} class="vesper-command-item-icon"  />}
      {children}
    </div>
  ;
}

export function CommandShortcut({ children }) { return <span class="vesper-command-shortcut">{children}</span>; }
