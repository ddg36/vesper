const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// checked acepta true/false/'indeterminate'. El input nativo se mantiene
// real (sr-only) -- accesibilidad y :checked/:indeterminate vienen gratis
// de CSS, no hay que simularlos a mano.
export function Checkbox({ checked, defaultChecked = false, onCheckedChange, disabled, invalid, id, className = '' }) {
  const [internal, setInternal] = useState(defaultChecked);
  const controlled = checked !== undefined;
  const value = controlled ? checked : internal;
  const indeterminate = value === 'indeterminate';
  const ref = useRef(null);

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  function handleChange(e) {
    const next = e.currentTarget.checked;
    if (!controlled) setInternal(next);
    onCheckedChange?.(next);
  }

  return html`
    <span class=${['au-checkbox', className].filter(Boolean).join(' ')}>
      <input
        ref=${ref}
        type="checkbox"
        id=${id}
        checked=${indeterminate ? false : !!value}
        disabled=${disabled}
        aria-invalid=${invalid ? 'true' : undefined}
        onChange=${handleChange}
      />
      <span class="au-checkbox-box">
        <span class="au-checkbox-icon au-checkbox-icon-check"><${Icon} name="check" size=${12} /><//>
        <span class="au-checkbox-icon au-checkbox-icon-indeterminate"><${Icon} name="minus" size=${12} /><//>
      </span>
    </span>
  `;
}


import { Field, FieldLabel, FieldContent, FieldDescription } from '/ui/components/basics/field/Field.js';

const TABLE_ROWS = [
  { id: 'r1', name: 'Factura #204', amount: '$120,00' },
  { id: 'r2', name: 'Factura #205', amount: '$88,50' },
  { id: 'r3', name: 'Factura #206', amount: '$310,00' },
];

function TableDemo() {
  const [selected, setSelected] = useState(() => new Set());
  const allState = selected.size === 0 ? false : selected.size === TABLE_ROWS.length ? true : 'indeterminate';

  function toggleRow(id) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelected(prev => (prev.size === TABLE_ROWS.length ? new Set() : new Set(TABLE_ROWS.map(r => r.id))));
  }

  return html`
    <table class="au-checkbox-demo-table">
      <thead>
        <tr>
          <th><${Checkbox} checked=${allState} onCheckedChange=${toggleAll} /><//>
          <th>Factura<//>
          <th>Monto<//>
        </tr>
      </thead>
      <tbody>
        ${TABLE_ROWS.map(row => html`
          <tr key=${row.id} class=${selected.has(row.id) ? 'is-selected' : ''}>
            <td><${Checkbox} checked=${selected.has(row.id)} onCheckedChange=${() => toggleRow(row.id)} /><//>
            <td>${row.name}<//>
            <td>${row.amount}<//>
          </tr>
        `)}
      </tbody>
    </table>
  `;
}

function SelectAllDemo() {
  const items = ['Notificaciones por email', 'Notificaciones push', 'Resumen semanal'];
  const [checkedSet, setCheckedSet] = useState(() => new Set(items));

  function toggleOne(item) {
    setCheckedSet(prev => {
      const next = new Set(prev);
      next.has(item) ? next.delete(item) : next.add(item);
      return next;
    });
  }

  function toggleAll() {
    setCheckedSet(prev => (prev.size === items.length ? new Set() : new Set(items)));
  }

  const allState = checkedSet.size === 0 ? false : checkedSet.size === items.length ? true : 'indeterminate';

  return html`
    <div class="au-checkbox-demo-list">
      <label class="au-checkbox-row au-checkbox-row-strong">
        <${Checkbox} checked=${allState} onCheckedChange=${toggleAll} />
        <span>Seleccionar todo<//>
      </label>
      ${items.map(item => html`
        <label class="au-checkbox-row au-checkbox-row-indent" key=${item}>
          <${Checkbox} checked=${checkedSet.has(item)} onCheckedChange=${() => toggleOne(item)} />
          <span>${item}<//>
        </label>
      `)}
    </div>
  `;
}

export function Demo() {
  const [basic, setBasic] = useState(true);
  const [terms, setTerms] = useState(false);
  const [invalidChecked, setInvalidChecked] = useState(false);

  return html`
    <div class="flex flex-col gap-6">
      <div class="flex flex-col gap-2">
        <p class="au-checkbox-demo-label">Básico<//>
        <${Field}>
          <${Checkbox} checked=${basic} onCheckedChange=${setBasic} id="au-checkbox-demo-basic" />
          <${FieldLabel} htmlFor="au-checkbox-demo-basic">Aceptar términos y condiciones<//>
        <//>
      </div>

      <div class="flex flex-col gap-2">
        <p class="au-checkbox-demo-label">Con descripción<//>
        <${Field}>
          <${Checkbox} checked=${terms} onCheckedChange=${setTerms} id="au-checkbox-demo-desc" />
          <${FieldContent}>
            <${FieldLabel} htmlFor="au-checkbox-demo-desc">Usar esta configuración para futuros proyectos<//>
            <${FieldDescription}>Guarda estas preferencias como default la próxima vez que crees un proyecto.<//>
          <//>
        <//>
      </div>

      <div class="flex flex-col gap-2">
        <p class="au-checkbox-demo-label">Inválido<//>
        <${Field} invalid=${!invalidChecked}>
          <${Checkbox} checked=${invalidChecked} onCheckedChange=${setInvalidChecked} invalid=${!invalidChecked} id="au-checkbox-demo-invalid" />
          <${FieldContent}>
            <${FieldLabel} htmlFor="au-checkbox-demo-invalid">Tenés que aceptar para continuar<//>
            <${FieldDescription}>${invalidChecked ? 'Listo.' : 'Este campo es obligatorio.'}<//>
          <//>
        <//>
      </div>

      <div class="flex flex-col gap-2">
        <p class="au-checkbox-demo-label">Deshabilitado<//>
        <${Field} disabled>
          <${Checkbox} checked=${true} disabled id="au-checkbox-demo-disabled" />
          <${FieldLabel} htmlFor="au-checkbox-demo-disabled">No se puede tocar<//>
        <//>
      </div>

      <div class="flex flex-col gap-2">
        <p class="au-checkbox-demo-label">Grupo (con "seleccionar todo" indeterminado)<//>
        <${SelectAllDemo} />
      </div>

      <div class="flex flex-col gap-2">
        <p class="au-checkbox-demo-label">Tabla<//>
        <${TableDemo} />
      </div>
    </div>
  `;
}
