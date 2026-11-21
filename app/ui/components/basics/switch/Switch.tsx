import { h } from 'preact';
import { useState } from 'preact/hooks';
import './switch.css';

export function Switch({ checked, defaultChecked = false, onCheckedChange, disabled, id, className = '', ...rest }) {
  const [internal, setInternal] = useState(defaultChecked);
  const controlled = checked !== undefined;
  const value = controlled ? checked : internal;

  function handleChange(e) {
    const next = e.currentTarget.checked;
    if (!controlled) setInternal(next);
    onCheckedChange?.(next);
  }

  return <span class={['vesper-switch', className].filter(Boolean).join(' ')}>
      <input {...rest} type="checkbox" role="switch" id={id} checked={!!value} disabled={disabled} onChange={handleChange} />
      <span class="vesper-switch-track"><span class="vesper-switch-thumb"></span></span>
    </span>;
}
