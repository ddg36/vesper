const { html } = globalThis;
const { useState } = globalThis.preactHooks;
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

export function Tabs({ value, defaultValue, onValueChange, className = '', children }) {
  const [internal, setInternal] = useState(defaultValue ?? null);
  const controlled = value !== undefined;
  const current = controlled ? value : internal;

  function select(v) {
    if (!controlled) setInternal(v);
    onValueChange?.(v);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type === TabsTrigger) return cloneElement(child, { active: current === child.props.value, onClick: () => select(child.props.value) });
    if (child?.type === TabsContent) return cloneElement(child, { active: current === child.props.value });
    return child;
  });

  return html`<div class=${['au-tabs', className].filter(Boolean).join(' ')}>${cloned}</div>`;
}

export function TabsList({ className = '', children }) {
  return html`<div class=${['au-tabs-list', className].filter(Boolean).join(' ')} role="tablist">${children}</div>`;
}

export function TabsTrigger({ active, onClick, disabled, className = '', children }) {
  const cls = ['au-tabs-trigger', active && 'is-active', className].filter(Boolean).join(' ');
  return html`<button type="button" class=${cls} onClick=${onClick} disabled=${disabled} role="tab" aria-selected=${active ? 'true' : 'false'}>${children}</button>`;
}

export function TabsContent({ active, className = '', children }) {
  if (!active) return null;
  return html`<div class=${['au-tabs-content', className].filter(Boolean).join(' ')} role="tabpanel">${children}</div>`;
}


export function Demo() {
  return html`
    <${Tabs} defaultValue="account" className="au-tabs-demo">
      <${TabsList}>
        <${TabsTrigger} value="account">Cuenta<//>
        <${TabsTrigger} value="password">Contraseña<//>
        <${TabsTrigger} value="team" disabled>Equipo<//>
      <//>
      <${TabsContent} value="account">
        <p class="au-tabs-demo-text">Hacé cambios a tu cuenta acá.<//>
      <//>
      <${TabsContent} value="password">
        <p class="au-tabs-demo-text">Cambiá tu contraseña acá.<//>
      <//>
    <//>
  `;
}
