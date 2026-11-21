import { h } from 'preact';
import type { ComponentChildren, JSX } from 'preact';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './native-select.css';

// Wrapper del <select> nativo del browser -- accesibilidad/teclado/mobile
// gratis. Para un dropdown custom con estilos propios en cada opción, ver
// Select (el otro componente).
export function NativeSelect({ invalid, className = '', children, ...rest }: Omit<JSX.SelectHTMLAttributes<HTMLSelectElement>, 'children'> & {
  invalid?: boolean; className?: string; children?: ComponentChildren;
}) {
  return <span class={['vesper-native-select', className].filter(Boolean).join(' ')}>
      <select aria-invalid={invalid ? 'true' : undefined} {...rest}>{children}</select>
      <Icon name="chevronDown" size={14} class="vesper-native-select-icon"  />
    </span>;
}
