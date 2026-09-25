import { h } from 'preact';
import { useState, useRef } from 'preact/hooks';
import './input-otp.css';

// A single logical <input> (the value is always the full string), but
// rendered as N boxes -- auto-advances focus on typing, backs off with
// backspace, and pasting a full code distributes it across the boxes.
export function InputOTP({ length = 6, value, onChange, className = '' }) {
  const [internal, setInternal] = useState('');
  const controlled = value !== undefined;
  const current = (controlled ? value : internal) || '';
  const refs = useRef([]);

  function setValue(next) {
    const clipped = next.slice(0, length);
    if (!controlled) setInternal(clipped);
    onChange?.(clipped);
  }

  function onDigitInput(i, e) {
    const digit = e.currentTarget.value.replace(/\D/g, '').slice(-1);
    const chars = current.split('');
    chars[i] = digit || '';
    setValue(chars.join('').replace(/\s+$/, ''));
    if (digit && i < length - 1) refs.current[i + 1]?.focus();
  }

  function onKeyDown(i, e) {
    if (e.key === 'Backspace' && !current[i] && i > 0) {
      refs.current[i - 1]?.focus();
    }
  }

  function onPaste(e) {
    e.preventDefault();
    const text = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, length);
    setValue(text);
    refs.current[Math.min(text.length, length - 1)]?.focus();
  }

  return <div class={['vesper-input-otp', className].filter(Boolean).join(' ')} onPaste={onPaste}>
      {Array.from({ length }, (_, i) => (
        <input
          key={i}
          ref={el => { refs.current[i] = el; }}
          class="vesper-input-otp-box"
          inputmode="numeric"
          maxlength="1"
          value={current[i] || ''}
          onInput={e => onDigitInput(i, e)}
          onKeyDown={e => onKeyDown(i, e)}
        />
      ))}
    </div>
  ;
}
