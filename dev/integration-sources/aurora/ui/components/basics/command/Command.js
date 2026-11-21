const { html } = globalThis;
const { useState, useContext, useMemo } = globalThis.preactHooks;
const { createContext } = globalThis.preact;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// Árbol hondo (Group > Item) + necesita coordinar teclado (arriba/abajo/
// enter) entre todos los items visibles a la vez -- Context, mismo caso
// que Sidebar.
const CommandContext = createContext({ query: '', activeValue: null, onSelect: () => {} });

function collectItems(node, out) {
  if (node == null || typeof node !== 'object') return;
  if (Array.isArray(node)) { node.forEach(n => collectItems(n, out)); return; }
  if (node.type === CommandItem) { out.push({ value: node.props.value, keywords: node.props.keywords, label: node.props.children }); return; }
  if (node.props?.children != null) collectItems(node.props.children, out);
}

function matches(item, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  const text = [item.value, item.keywords, typeof item.label === 'string' ? item.label : ''].filter(Boolean).join(' ').toLowerCase();
  return text.includes(q);
}

export function Command({ onSelect, className = '', children }) {
  const [query, setQuery] = useState('');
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

  return html`
    <${CommandContext.Provider} value=${{ query, setQuery, activeValue, onSelect: handleSelect, visibleCount: visibleItems.length, onKeyDown }}>
      <div class=${['au-command', className].filter(Boolean).join(' ')} onKeyDown=${onKeyDown}>${children}</div>
    <//>
  `;
}

export function CommandInput({ placeholder = 'Buscar...' }) {
  const { query, setQuery } = useContext(CommandContext);
  return html`
    <div class="au-command-input-wrap">
      <${Icon} name="search" size=${14} class="au-command-input-icon" />
      <input class="au-command-input" placeholder=${placeholder} value=${query} onInput=${e => setQuery(e.currentTarget.value)} autofocus />
    </div>
  `;
}

export function CommandList({ children }) { return html`<div class="au-command-list">${children}</div>`; }

export function CommandEmpty({ children }) {
  const { visibleCount } = useContext(CommandContext);
  if (visibleCount > 0) return null;
  return html`<div class="au-command-empty">${children}</div>`;
}

export function CommandGroup({ heading, children }) {
  return html`
    <div class="au-command-group">
      ${heading && html`<div class="au-command-group-heading">${heading}</div>`}
      ${children}
    </div>
  `;
}

export function CommandSeparator() { return html`<div class="au-command-separator"></div>`; }

export function CommandItem({ value, keywords, icon, disabled, children }) {
  const { query, activeValue, onSelect } = useContext(CommandContext);
  const item = { value, keywords, label: children };
  if (!matches(item, query)) return null;
  const active = activeValue === value;
  return html`
    <div
      class=${['au-command-item', active && 'is-active'].filter(Boolean).join(' ')}
      role="option"
      aria-disabled=${disabled ? 'true' : undefined}
      onMouseDown=${e => { e.preventDefault(); if (!disabled) onSelect(value); }}
    >
      ${icon && html`<${Icon} name=${icon} size=${14} class="au-command-item-icon" />`}
      ${children}
    </div>
  `;
}

export function CommandShortcut({ children }) { return html`<span class="au-command-shortcut">${children}</span>`; }


export function Demo() {
  const [selected, setSelected] = useState('');

  return html`
    <div class="flex flex-col gap-2" style="max-width:300px;">
      <${Command} className="au-command-demo" onSelect=${setSelected}>
        <${CommandInput} placeholder="Escribí un comando..." />
        <${CommandList}>
          <${CommandEmpty}>Sin resultados.<//>
          <${CommandGroup} heading="Sugerencias">
            <${CommandItem} value="calendario" icon="chevronRight">
              Calendario
              <${CommandShortcut}>⌘K<//>
            <//>
            <${CommandItem} value="emoji" icon="check">Buscar emoji<//>
            <${CommandItem} value="calculadora" icon="chevronRight">Calculadora<//>
          <//>
          <${CommandSeparator} />
          <${CommandGroup} heading="Configuración">
            <${CommandItem} value="perfil" icon="bookmark">Perfil<//>
            <${CommandItem} value="ajustes" icon="warning" keywords="settings preferencias">Ajustes<//>
          <//>
        <//>
      <//>
      ${selected && html`<p style="margin:0;font-size:12px;color:var(--aurora-text-dim);">Elegiste: <strong style="color:var(--aurora-accent);">${selected}<//><//>`}
    </div>
  `;
}
