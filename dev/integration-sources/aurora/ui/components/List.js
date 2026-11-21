const { html } = globalThis;
import { Icon, resolveIconName } from './Icon.js';

export function List({ children, class: cls, layout = 'list' }) {
  const safeChildren = Array.isArray(children) ? children.filter(Boolean) : (children ? [children] : []);
  return html`<div class=${['au-list', layout === 'grid' ? 'grid' : 'flex flex-col', 'gap-0.5', cls].filter(Boolean).join(' ')}>${safeChildren}</div>`;
}

export function ListItem({ icon, name, sub, info, onClick, onContextMenu, onAuxClick, onMouseDown, onDragStart, onDragEnd, draggable, data, class: cls, children }) {
  const dataAttrs = {};
  if (data && typeof data === 'object') {
    for (const [key, value] of Object.entries(data)) {
      const attr = key === 'trackId' ? 'data-track-id' : key === 'trackUrl' ? 'data-track-url' : key.startsWith('data-')
        ? key
        : `data-${key}`;
      dataAttrs[attr] = value == null ? undefined : String(value);
    }
  }
  return html`
    <div ...${dataAttrs} draggable=${draggable} class=${['au-list-item flex items-center gap-2 px-3 py-2 transition-colors', onClick && 'cursor-pointer', cls].filter(Boolean).join(' ')} onClick=${onClick} onContextMenu=${onContextMenu} onAuxClick=${onAuxClick} onMouseDown=${onMouseDown} onDragStart=${onDragStart} onDragEnd=${onDragEnd}>
      ${icon && html`<span class="au-list-icon">${resolveIconName(icon) ? html`<${Icon} name=${icon} size=${16} />` : icon}</span>`}
      ${(name || sub || info) && html`
        <div class="flex-1 min-w-0">
          ${name && html`<div class="text-sm text-aurora-text truncate">${name}</div>`}
          ${(sub || info) && html`<div class="text-xs text-aurora-text-muted truncate">${sub || info}</div>`}
        </div>
      `}
      ${children}
    </div>
  `;
}

export function ListActions({ children }) {
  return html`<div class="au-list-actions flex items-center gap-1">${children}</div>`;
}
