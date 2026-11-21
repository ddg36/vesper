const { html } = globalThis;
const { useState, useRef } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;

function injectRecursive(node, mapFn) {
  if (node == null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(n => injectRecursive(n, mapFn));
  let current = mapFn(node) ?? node;
  if (current.props?.children != null) {
    const newChildren = injectRecursive(current.props.children, mapFn);
    if (newChildren !== current.props.children) current = cloneElement(current, { children: newChildren });
  }
  return current;
}

// Panel-group de DOS paneles (el caso real más común) separados por un
// handle arrastrable. El ratio (0-1) se guarda en el grupo y se aplica
// como flex-basis a cada panel. Drag con rAF-throttle contra
// document.mousemove -- mismo patrón que ya usa Aurora en split-panes.js
// (acá reimplementado independiente, no importado).
export function ResizablePanelGroup({ direction = 'horizontal', className = '', children }) {
  const [ratio, setRatio] = useState(0.5);
  const groupRef = useRef(null);

  const cloned = injectRecursive(children, child => {
    if (child?.type === ResizablePanel) {
      const isFirst = child.props.slot !== 'last';
      return cloneElement(child, { size: isFirst ? ratio : 1 - ratio, direction });
    }
    if (child?.type === ResizableHandle) return cloneElement(child, { groupRef, onRatioChange: setRatio, direction });
    return child;
  });

  const cls = ['au-resizable-group', direction === 'vertical' && 'au-resizable-group-vertical', className].filter(Boolean).join(' ');
  return html`<div class=${cls} ref=${groupRef}>${cloned}</div>`;
}

export function ResizablePanel({ size = 0.5, direction, minSize = 0.1, className = '', children }) {
  const pct = Math.max(minSize, size) * 100;
  return html`<div class=${['au-resizable-panel', className].filter(Boolean).join(' ')} style=${`flex-basis:${pct}%;`}>${children}</div>`;
}

export function ResizableHandle({ groupRef, onRatioChange, direction = 'horizontal' }) {
  function onMouseDown(e) {
    e.preventDefault();
    const container = groupRef.current;
    if (!container) return;
    let rafId = null;
    let pending = null;
    const flush = () => { rafId = null; if (pending !== null) onRatioChange(pending); };
    const onMove = (ev) => {
      const rect = container.getBoundingClientRect();
      const raw = direction === 'vertical'
        ? (ev.clientY - rect.top) / rect.height
        : (ev.clientX - rect.left) / rect.width;
      pending = Math.min(0.9, Math.max(0.1, raw));
      if (rafId === null) rafId = requestAnimationFrame(flush);
    };
    const onUp = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (pending !== null) onRatioChange(pending);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      container.classList.remove('au-resizable-dragging');
    };
    container.classList.add('au-resizable-dragging');
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  return html`<div class=${['au-resizable-handle', direction === 'vertical' && 'au-resizable-handle-vertical'].filter(Boolean).join(' ')} onMouseDown=${onMouseDown}></div>`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-6">
      <${ResizablePanelGroup} className="au-resizable-demo">
        <${ResizablePanel}>
          <div class="au-resizable-demo-pane">Uno<//>
        <//>
        <${ResizableHandle} />
        <${ResizablePanel} slot="last">
          <div class="au-resizable-demo-pane">Dos<//>
        <//>
      <//>

      <${ResizablePanelGroup} direction="vertical" className="au-resizable-demo au-resizable-demo-vertical">
        <${ResizablePanel}>
          <div class="au-resizable-demo-pane">Arriba<//>
        <//>
        <${ResizableHandle} />
        <${ResizablePanel} slot="last">
          <div class="au-resizable-demo-pane">Abajo<//>
        <//>
      <//>
    </div>
  `;
}
