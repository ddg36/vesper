const html = (...args) => globalThis.html(...args);

export function SplitPane({
  sidebar,
  sidebarWidth = 'md:w-56',
  sidebarMaxH = 'max-h-40',
  sidebarClassName = '',
  mainClassName = '',
  className = '',
  children,
}) {
  return html`
    <div class=${`flex flex-col md:flex-row h-full min-h-0 ${className}`}>
      <aside class=${`shrink-0 overflow-auto ${sidebarWidth} ${sidebarMaxH} md:max-h-none border-b md:border-b-0 md:border-r ${sidebarClassName}`} style="border-color:var(--aurora-border);background:color-mix(in srgb, var(--aurora-surface-1) 88%, transparent);">
        ${sidebar}
      </aside>
      <div class=${`flex flex-col flex-1 min-w-0 min-h-0 overflow-auto ${mainClassName}`}>
        ${children}
      </div>
    </div>
  `;
}
