const { html } = globalThis;
const { useState, useRef } = globalThis.preactHooks;

// Un solo <input> lógico (el valor es siempre el string completo), pero
// renderizado como N cajas -- auto-avanza foco al tipear, retrocede con
// backspace, y pegar un código completo lo reparte en las cajas.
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

  return html`
    <div class=${['au-input-otp', className].filter(Boolean).join(' ')} onPaste=${onPaste}>
      ${Array.from({ length }, (_, i) => html`
        <input
          key=${i}
          ref=${el => { refs.current[i] = el; }}
          class="au-input-otp-box"
          inputmode="numeric"
          maxlength="1"
          value=${current[i] || ''}
          onInput=${e => onDigitInput(i, e)}
          onKeyDown=${e => onKeyDown(i, e)}
        />
      `)}
    </div>
  `;
}


export function Demo() {
  const [code, setCode] = useState('');
  return html`
    <div class="flex flex-col gap-3">
      <${InputOTP} length=${6} value=${code} onChange=${setCode} />
      <p style="margin:0;font-size:12px;color:var(--aurora-text-dim);">Código: <strong style="color:var(--aurora-accent);font-family:ui-monospace,monospace;">${code || '––––––'}<//><//>
    </div>
  `;
}
