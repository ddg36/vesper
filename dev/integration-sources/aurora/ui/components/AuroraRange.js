const html = (...args) => globalThis.html(...args);

export function AuroraRange({
  min = 0,
  max = 100,
  step = 1,
  value = min,
  onInput,
  ariaLabel = 'Valor',
  class: className = '',
  disabled = false,
}) {
  const numericValue = Number(value);
  const numericMin = Number(min);
  const numericMax = Number(max);
  const percent = numericMax > numericMin
    ? Math.max(0, Math.min(100, ((numericValue - numericMin) / (numericMax - numericMin)) * 100))
    : 0;

  return html`<input
    class=${`aurora-range ${className}`.trim()}
    type="range"
    min=${min}
    max=${max}
    step=${step}
    value=${value}
    disabled=${disabled}
    aria-label=${ariaLabel}
    style=${`--aurora-range-percent:${percent}%;`}
    onInput=${onInput}
  />`;
}
