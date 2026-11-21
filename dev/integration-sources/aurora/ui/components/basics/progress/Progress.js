const { html } = globalThis;

export function Progress({ value = 0, max = 100, className = '' }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return html`
    <div class=${['au-progress', className].filter(Boolean).join(' ')} role="progressbar" aria-valuenow=${value} aria-valuemin="0" aria-valuemax=${max}>
      <div class="au-progress-fill" style=${`width:${pct}%`}></div>
    </div>
  `;
}


export function Demo() {
  const { useState, useEffect } = globalThis.preactHooks;
  const [value, setValue] = useState(35);

  useEffect(() => {
    const id = setInterval(() => setValue(v => (v >= 100 ? 10 : v + 12)), 900);
    return () => clearInterval(id);
  }, []);

  return html`
    <div class="flex flex-col gap-4" style="max-width:300px;">
      <${Progress} value=${value} />
      <${Progress} value=${66} />
      <${Progress} value=${100} />
    </div>
  `;
}
