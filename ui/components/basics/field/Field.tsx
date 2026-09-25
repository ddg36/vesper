import { h } from 'preact';
import './field.css';

// Small base -- what Checkbox needs today (control+text row, with
// invalid/disabled state hooks via data-attrs for CSS). When "Field"
// gets its turn in the full list, this extends right here
// (FieldSet, FieldGroup, FieldError, etc), not duplicated.
export function Field({ orientation = 'horizontal', invalid, disabled, className = '', children }) {
  const cls = ['vesper-field', orientation === 'vertical' && 'vesper-field-vertical', className].filter(Boolean).join(' ');
  return <div class={cls} data-invalid={invalid || undefined} data-disabled={disabled || undefined}>{children}</div>;
}

export function FieldLabel({ htmlFor, className = '', children }) {
  return <label class={['vesper-field-label', className].filter(Boolean).join(' ')} for={htmlFor}>{children}</label>;
}

export function FieldContent({ className = '', children }) {
  return <div class={['vesper-field-content', className].filter(Boolean).join(' ')}>{children}</div>;
}

export function FieldDescription({ className = '', children }) {
  return <p class={['vesper-field-description', className].filter(Boolean).join(' ')}>{children}</p>;
}
