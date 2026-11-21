const { html } = globalThis;
const { useRef } = globalThis.preactHooks;
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.js';

export function ButtonGroup({ orientation = 'horizontal', ariaLabel, className = '', children }) {
  const ref = useRef(null);
  // Solo horizontal -- en vertical la rueda ya hace lo suyo naturalmente.
  useWheelHorizontalScroll(orientation === 'horizontal' ? ref : { current: null });
  const cls = ['au-button-group', className].filter(Boolean).join(' ');
  return html`<div ref=${ref} class=${cls} role="group" aria-label=${ariaLabel} data-orientation=${orientation}>${children}</div>`;
}

export function ButtonGroupSeparator({ orientation = 'vertical' }) {
  return html`<div class="au-button-group-separator" role="separator" data-orientation=${orientation}></div>`;
}

export function ButtonGroupText({ children }) {
  return html`<div class="au-button-group-text">${children}</div>`;
}


const { useState } = globalThis.preactHooks;
import { Button } from '/ui/components/basics/button/Button.js';

export function Demo() {
  const [align, setAlign] = useState('left');
  return html`
    <div class="flex flex-col gap-3">
      <${ButtonGroup}>
        <${Button}>Uno<//>
        <${Button}>Dos<//>
        <${Button}>Tres<//>
      <//>
      <${ButtonGroup}>
        <${Button} active=${align === 'left'} onClick=${() => setAlign('left')} icon="chevronLeft" iconOnly title="Izquierda" />
        <${Button} active=${align === 'center'} onClick=${() => setAlign('center')} icon="check" iconOnly title="Centro" />
        <${Button} active=${align === 'right'} onClick=${() => setAlign('right')} icon="chevronRight" iconOnly title="Derecha" />
      <//>
      <div class="flex gap-4 items-start">
        <${ButtonGroup} orientation="vertical">
          <${Button}>Arriba<//>
          <${Button}>Medio<//>
          <${Button}>Abajo<//>
        <//>
        <${ButtonGroup}>
          <${Button} variant="outline">Guardar<//>
          <${ButtonGroupSeparator} />
          <${Button} variant="outline">Cancelar<//>
        <//>
        <${ButtonGroup}>
          <${ButtonGroupText}>Filtro<//>
          <${Button} variant="outline">Aplicar<//>
        <//>
      </div>
      <${ButtonGroup} ariaLabel="Grupos anidados con espacio entre sí">
        <${ButtonGroup}>
          <${Button} size="sm">A<//>
          <${Button} size="sm">B<//>
        <//>
        <${ButtonGroup}>
          <${Button} size="sm">C<//>
          <${Button} size="sm">D<//>
        <//>
      <//>
      <p style="color:var(--aurora-text-dim);font-size:12px;margin:0;">Con scroll horizontal (contenedor angosto, muchos botones -- no se achican, se scrollean):</p>
      <div style="max-width:280px;">
        <${ButtonGroup}>
          ${Array.from({ length: 12 }, (_, i) => html`<${Button} key=${i} size="sm">Opción ${i + 1}<//>`)}
        <//>
      </div>
    </div>
  `;
}
