const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;

// value/defaultValue son SIEMPRE array (uno o dos thumbs -- rango). Drag
// con mousemove/mouseup a nivel window, mismo patrón ya usado en
// Resizable/Drawer (y en split-panes.js, producción real de Aurora).
export function Slider({ value, defaultValue = [0], onValueChange, min = 0, max = 100, step = 1, disabled, className = '' }) {
  const [internal, setInternal] = useState(defaultValue);
  const controlled = value !== undefined;
  const values = controlled ? value : internal;
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const trackRef = useRef(null);

  function commit(next) {
    if (!controlled) setInternal(next);
    onValueChange?.(next);
  }

  function valueFromClientX(clientX) {
    const rect = trackRef.current.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const raw = min + ratio * (max - min);
    const stepped = Math.round(raw / step) * step;
    return Math.min(max, Math.max(min, stepped));
  }

  function startDrag(index, e) {
    if (disabled) return;
    e.preventDefault();
    function apply(clientX) {
      const v = valueFromClientX(clientX);
      const next = [...valuesRef.current];
      next[index] = v;
      if (index > 0) next[index] = Math.max(next[index], next[index - 1]);
      if (index < next.length - 1) next[index] = Math.min(next[index], next[index + 1]);
      commit(next);
    }
    function onMove(ev) { apply(ev.touches ? ev.touches[0].clientX : ev.clientX); }
    function onUp() {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onUp);
    }
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onUp);
  }

  function onKeyDown(index, e) {
    if (disabled) return;
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    const next = [...values];
    next[index] = Math.min(max, Math.max(min, next[index] + dir * step));
    if (index > 0) next[index] = Math.max(next[index], next[index - 1]);
    if (index < next.length - 1) next[index] = Math.min(next[index], next[index + 1]);
    commit(next);
  }

  function pct(v) { return ((v - min) / (max - min)) * 100; }
  const isRange = values.length > 1;
  const rangeStart = isRange ? pct(values[0]) : 0;
  const rangeEnd = pct(values[values.length - 1]);

  return html`
    <div class=${['au-slider', disabled && 'is-disabled', className].filter(Boolean).join(' ')} ref=${trackRef}>
      <div class="au-slider-track">
        <div class="au-slider-range" style=${`left:${rangeStart}%;right:${100 - rangeEnd}%;`}></div>
      </div>
      ${values.map((v, i) => html`
        <div
          key=${i}
          class="au-slider-thumb"
          style=${`left:${pct(v)}%;`}
          role="slider"
          tabIndex=${disabled ? -1 : 0}
          aria-valuemin=${min}
          aria-valuemax=${max}
          aria-valuenow=${v}
          onMouseDown=${e => startDrag(i, e)}
          onTouchStart=${e => startDrag(i, e)}
          onKeyDown=${e => onKeyDown(i, e)}
        ></div>
      `)}
    </div>
  `;
}


export function Demo() {
  const [single, setSingle] = useState([50]);
  const [range, setRange] = useState([25, 75]);

  return html`
    <div class="flex flex-col gap-8" style="max-width:280px;">
      <div class="flex flex-col gap-2">
        <p class="au-slider-demo-label">Volumen: ${single[0]}<//>
        <${Slider} value=${single} onValueChange=${setSingle} />
      </div>
      <div class="flex flex-col gap-2">
        <p class="au-slider-demo-label">Rango de precio: $${range[0]} – $${range[1]}<//>
        <${Slider} value=${range} onValueChange=${setRange} min=${0} max=${200} step=${5} />
      </div>
      <div class="flex flex-col gap-2">
        <p class="au-slider-demo-label">Deshabilitado<//>
        <${Slider} value=${[40]} disabled />
      </div>
    </div>
  `;
}
