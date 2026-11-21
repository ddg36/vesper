import { h } from 'preact';
import type { JSX } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import './checkbox.css';

// checked acepta true/false/'indeterminate'. El input nativo se mantiene
// real (sr-only) -- accesibilidad y :checked/:indeterminate vienen gratis
// de CSS, no hay que simularlos a mano.
export type CheckboxProps = Omit<JSX.InputHTMLAttributes<HTMLInputElement>, 'checked' | 'defaultChecked' | 'onChange'> & {
  checked?: boolean | 'indeterminate';
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  invalid?: boolean;
};

export function Checkbox({ checked, defaultChecked = false, onCheckedChange, disabled, invalid, id, className = '', ...rest }: CheckboxProps) {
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

  return <span class={['vesper-checkbox', className].filter(Boolean).join(' ')}>
      <input
        {...rest}
        ref={ref}
        type="checkbox"
        id={id}
        checked={indeterminate ? false : !!value}
        disabled={disabled}
        aria-invalid={invalid ? 'true' : undefined}
        onChange={handleChange}
      />
      <span class="vesper-checkbox-box">
        <span class="vesper-checkbox-icon vesper-checkbox-icon-check"><Icon name="check" size={12}  /></span>
        <span class="vesper-checkbox-icon vesper-checkbox-icon-indeterminate"><Icon name="minus" size={12}  /></span>
      </span>
    </span>;
}
