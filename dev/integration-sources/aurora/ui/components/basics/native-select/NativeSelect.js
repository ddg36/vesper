const { html } = globalThis;
import { Icon } from '/ui/components/basics/_shared/Icon.js';

// Wrapper del <select> nativo del browser -- accesibilidad/teclado/mobile
// gratis. Para un dropdown custom con estilos propios en cada opción, ver
// Select (el otro componente).
export function NativeSelect({ invalid, className = '', children, ...rest }) {
  return html`
    <span class=${['au-native-select', className].filter(Boolean).join(' ')}>
      <select aria-invalid=${invalid ? 'true' : undefined} ...${rest}>${children}</select>
      <${Icon} name="chevronDown" size=${14} class="au-native-select-icon" />
    </span>
  `;
}


export function Demo() {
  return html`
    <div class="flex flex-col gap-3" style="max-width:220px;">
      <${NativeSelect}>
        <option value="">Elegí un tema<//>
        <option value="light">Claro<//>
        <option value="dark">Oscuro<//>
        <option value="auto">Automático<//>
      <//>
      <${NativeSelect} disabled>
        <option>Deshabilitado<//>
      <//>
    </div>
  `;
}
