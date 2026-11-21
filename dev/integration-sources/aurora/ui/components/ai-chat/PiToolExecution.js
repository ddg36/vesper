const html = (...args) => globalThis.html(...args);

function str(value) {
  return value == null ? '' : String(value);
}

function jsonCompact(value) {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  try { return JSON.stringify(value ?? {}); } catch { return str(value); }
}

function toolSummary(name, args, fallback = '') {
  const a = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const path = a.path || a.file_path || '';
  if (name === 'bash') return `$ ${a.command || a.cmd || fallback}`.trim();
  if (name === 'read') return [path || fallback, a.offset ? `:${a.offset}` : '', a.limit ? ` +${a.limit}` : ''].join('');
  if (name === 'write') return `${path || fallback}${typeof a.content === 'string' ? ` · ${a.content.length.toLocaleString()} chars` : ''}`;
  if (name === 'edit') {
    const count = Array.isArray(a.edits) ? a.edits.length : (a.oldText || a.old_text ? 1 : 0);
    return `${path || fallback}${count ? ` · ${count} cambio${count === 1 ? '' : 's'}` : ''}`;
  }
  if (name === 'grep') return `${a.pattern || a.query || ''}${path ? ` · ${path}` : ''}`.trim() || fallback;
  if (name === 'find') return `${a.pattern || a.name || ''}${path ? ` · ${path}` : ''}`.trim() || fallback;
  if (name === 'ls') return path || fallback || '.';
  return fallback || jsonCompact(args).slice(0, 160);
}

export function PiToolExecution({
  name = 'tool', args = {}, argsText = '', summary = '', output = '', status = 'success',
  expanded, onToggle, artifact = null, onArtifactOpen,
}) {
  const [internalExpanded, setInternalExpanded] = globalThis.preactHooks.useState(false);
  const isControlled = typeof expanded === 'boolean';
  const open = isControlled ? expanded : internalExpanded;
  const toggle = () => isControlled ? onToggle?.() : setInternalExpanded(value => !value);
  const normalized = status === 'error' ? 'error' : status === 'running' || status === 'preparing' || status === 'ready' ? 'running' : 'success';
  const glyph = normalized === 'running' ? '●' : normalized === 'error' ? '!' : '✓';
  const fullArgs = argsText || (typeof args === 'string' ? args : (() => { try { return JSON.stringify(args ?? {}, null, 2); } catch { return str(args); } })());
  const preview = summary || toolSummary(name, typeof args === 'object' ? args : {}, typeof args === 'string' ? args : argsText);

  return html`
    <div class=${`pi-tool-line--${normalized}`}>
      <button type="button" class="" aria-expanded=${open} onClick=${toggle}>
        <span class="" aria-hidden="true">${open ? '⌄' : '›'}</span>
        <span class="" aria-hidden="true">${glyph}</span>
        <span class="">${name}</span>
        <span class="" title=${preview}>${preview}</span>
      </button>
      ${open && html`
        <div class="">
          ${fullArgs && html`<pre class="">${fullArgs}</pre>`}
          ${output != null && String(output) !== '' && html`<pre class="">${String(output)}</pre>`}
          ${artifact?.path && html`
            <button type="button" class="" onClick=${() => onArtifactOpen?.(artifact)}>
              Abrir ${artifact.path.split('/').pop()}
            </button>
          `}
        </div>
      `}
    </div>
  `;
}
