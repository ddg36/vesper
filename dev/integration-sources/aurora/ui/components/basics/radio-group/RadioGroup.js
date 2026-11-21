const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;

// RadioGroupItem suele venir envuelto en un <label> (fila clickeable con
// texto al lado) -- clonar solo hijos DIRECTOS lo deja sin conectar. Sigue
// bajando SIEMPRE, incluso después de un match.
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

export function RadioGroup({ value, defaultValue, onValueChange, disabled, name, className = '', children }) {
  const [internal, setInternal] = useState(defaultValue ?? null);
  const controlled = value !== undefined;
  const current = controlled ? value : internal;
  const groupName = name || 'au-radio-group';

  function select(itemValue) {
    if (disabled) return;
    if (!controlled) setInternal(itemValue);
    onValueChange?.(itemValue);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type !== RadioGroupItem) return child;
    return cloneElement(child, {
      name: groupName,
      checked: current === child.props.value,
      onChange: () => select(child.props.value),
      disabled: disabled || child.props.disabled,
    });
  });

  return html`<div class=${['au-radio-group', className].filter(Boolean).join(' ')} role="radiogroup">${cloned}</div>`;
}

export function RadioGroupItem({ value, id, name, checked, onChange, disabled, className = '' }) {
  const ref = useRef(null);
  // Preact/DOM quirk: al montar varios radios del mismo `name` en el mismo
  // batch, el atributo `checked` declarativo no siempre "pega" en el
  // primero que debería quedar tildado. Forzarlo por ref post-mount es
  // seguro y no depende del orden de montaje.
  useEffect(() => {
    if (ref.current) ref.current.checked = !!checked;
  }, [checked]);

  return html`
    <span class=${['au-radio', className].filter(Boolean).join(' ')}>
      <input ref=${ref} type="radio" id=${id} name=${name} value=${value} checked=${!!checked} disabled=${disabled} onChange=${onChange} />
      <span class="au-radio-dot"></span>
    </span>
  `;
}


export function Demo() {
  const [plan, setPlan] = useState('pro');
  const OPTIONS = [
    { value: 'free', label: 'Gratis', desc: 'Lo básico, sin costo.' },
    { value: 'pro', label: 'Pro', desc: 'Todo lo necesario para el día a día.' },
    { value: 'team', label: 'Equipo', desc: 'Para varias personas trabajando juntas.' },
  ];

  return html`
    <${RadioGroup} value=${plan} onValueChange=${setPlan} className="flex flex-col gap-2" name="au-radio-demo-plan">
      ${OPTIONS.map(opt => html`
        <label class="au-radio-row" key=${opt.value}>
          <${RadioGroupItem} value=${opt.value} id=${'au-radio-demo-' + opt.value} />
          <span class="au-radio-copy">
            <strong>${opt.label}<//>
            <small>${opt.desc}<//>
          <//>
        </label>
      `)}
    <//>
  `;
}
