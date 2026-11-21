const { html } = globalThis;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

export function InputGroup({ className = '', children }) {
  return html`<div class=${['au-input-group', className].filter(Boolean).join(' ')}>${children}</div>`;
}

export function InputGroupAddon({ icon, className = '', children }) {
  return html`
    <span class=${['au-input-group-addon', className].filter(Boolean).join(' ')}>
      ${icon && html`<${Icon} name=${icon} size=${14} />`}
      ${children}
    </span>
  `;
}

export function InputGroupInput({ className = '', ...rest }) {
  return html`<input class=${['au-input-group-input', className].filter(Boolean).join(' ')} ...${rest} />`;
}

export function InputGroupButton({ onClick, disabled, className = '', children }) {
  return html`<button type="button" class=${['au-input-group-btn', className].filter(Boolean).join(' ')} onClick=${onClick} disabled=${disabled}>${children}</button>`;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-3" style="max-width:280px;">
      <${InputGroup}>
        <${InputGroupAddon} icon="search" />
        <${InputGroupInput} placeholder="Buscar..." />
      <//>
      <${InputGroup}>
        <${InputGroupAddon}>https://<//>
        <${InputGroupInput} placeholder="tu-sitio.com" />
      <//>
      <${InputGroup}>
        <${InputGroupInput} type="password" placeholder="Contraseña" />
        <${InputGroupButton}><${Icon} name="check" size=${13} /><//>
      <//>
    </div>
  `;
}
