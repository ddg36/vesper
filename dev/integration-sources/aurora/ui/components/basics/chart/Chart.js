const { html } = globalThis;
const { useState, useRef, useEffect } = globalThis.preactHooks;
const { cloneElement } = globalThis.preact;

// No hay Recharts acá (no hay npm/bundler) -- SVG nativo propio. Cubre lo
// mismo que el walkthrough real del doc (barras + grid + eje + tooltip +
// leyenda), no todo Recharts. Line/Pie/etc quedan afuera, igual que RTL en
// los componentes anteriores: limitación de infraestructura, no un olvido.

export function ChartContainer({ config = {}, className = '', children }) {
  const ref = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setSize({ width: Math.round(el.clientWidth), height: Math.round(el.clientHeight) });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const cssVars = Object.entries(config)
    .map(([key, val]) => {
      const color = val?.color || val?.theme?.light;
      return color ? `--color-${key}:${color}` : null;
    })
    .filter(Boolean)
    .join(';');

  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  const cloned = kids.map(child => cloneElement(child, { config, width: size.width, height: size.height }));

  return html`
    <div ref=${ref} class=${['au-chart-container', className].filter(Boolean).join(' ')} style=${cssVars}>
      ${size.width > 0 && size.height > 0 ? cloned : null}
    </div>
  `;
}

// Marcadores de configuración -- BarChart lee sus props, nunca los renderiza
// directo (por eso devuelven null si alguien los monta sueltos).
export function CartesianGrid({ vertical = false, horizontal = true }) { return null; }
export function XAxis({ dataKey, tickLine, tickMargin = 10, axisLine, tickFormatter }) { return null; }
export function Bar({ dataKey, fill, radius = 0 }) { return null; }
export function ChartTooltip({ content }) { return null; }
export function ChartLegend({ content }) { return null; }

export function BarChart({ data = [], config = {}, width = 0, height = 0, children }) {
  const [hoverIndex, setHoverIndex] = useState(null);
  const kids = (Array.isArray(children) ? children : [children]).filter(Boolean);
  const bars = kids.filter(c => c?.type === Bar);
  const grid = kids.find(c => c?.type === CartesianGrid);
  const xAxis = kids.find(c => c?.type === XAxis);
  const tooltip = kids.find(c => c?.type === ChartTooltip);
  const legend = kids.find(c => c?.type === ChartLegend);

  if (!width || !height || !data.length || !bars.length) return null;

  const margin = { top: 10, right: 10, bottom: xAxis ? 24 : 10, left: 10 };
  const legendH = legend ? 28 : 0;
  // El SVG solo puede ocupar lo que sobra después de la leyenda -- si acá
  // se usa el `height` completo del contenedor, el contenido total queda
  // más alto que lo medido, el contenedor (con min-height, no height fijo)
  // crece para acomodarlo, el ResizeObserver dispara de nuevo con un
  // número más grande, y así en loop infinito.
  const svgHeight = Math.max(1, height - legendH);
  const innerW = Math.max(1, width - margin.left - margin.right);
  const innerH = Math.max(1, svgHeight - margin.top - margin.bottom);

  const maxVal = Math.max(1, ...data.flatMap(d => bars.map(b => Number(d[b.props.dataKey]) || 0)));
  const groupWidth = innerW / data.length;
  const barGap = 3;
  const barWidth = Math.max(2, (groupWidth - barGap * 2) / bars.length);
  const yFor = v => innerH - (v / maxVal) * innerH;

  const gridLines = grid?.props.horizontal !== false
    ? [0, 1, 2, 3].map(i => innerH - (i / 3) * innerH)
    : [];

  return html`
    <div class="au-chart" onMouseLeave=${() => setHoverIndex(null)}>
      <svg width="100%" height=${svgHeight} viewBox="0 0 ${width} ${svgHeight}" preserveAspectRatio="none">
        <g transform="translate(${margin.left},${margin.top})">
          ${gridLines.map((y, i) => html`<line key=${i} x1="0" y1=${y} x2=${innerW} y2=${y} class="au-chart-grid-line" />`)}
          ${data.map((d, gi) => html`
            <g key=${gi} transform="translate(${gi * groupWidth},0)" onMouseEnter=${() => setHoverIndex(gi)}>
              <rect x="0" y="0" width=${groupWidth} height=${innerH} fill="transparent" />
              ${bars.map((b, bi) => {
                const val = Number(d[b.props.dataKey]) || 0;
                const by = yFor(val);
                const bh = innerH - by;
                const fill = b.props.fill || `var(--color-${b.props.dataKey})`;
                return html`
                  <rect
                    key=${bi}
                    x=${barGap + bi * barWidth}
                    y=${by}
                    width=${Math.max(0, barWidth - 2)}
                    height=${Math.max(0, bh)}
                    rx=${b.props.radius}
                    fill=${fill}
                    stroke=${`color-mix(in srgb, ${fill} 55%, black)`}
                    stroke-width="1"
                    class=${['au-chart-bar', hoverIndex === gi && 'au-chart-bar-hover'].filter(Boolean).join(' ')}
                  />
                `;
              })}
            </g>
          `)}
        </g>
        ${xAxis && html`
          <g transform="translate(${margin.left},${margin.top + innerH + xAxis.props.tickMargin})">
            ${data.map((d, gi) => {
              const raw = String(d[xAxis.props.dataKey] ?? '');
              const label = xAxis.props.tickFormatter ? xAxis.props.tickFormatter(raw) : raw;
              return html`<text key=${gi} x=${gi * groupWidth + groupWidth / 2} y="0" text-anchor="middle" class="au-chart-tick">${label}</text>`;
            })}
          </g>
        `}
      </svg>
      ${tooltip && hoverIndex != null && html`
        <div class="au-chart-tooltip-wrap" style=${`left:${((hoverIndex + 0.5) / data.length) * 100}%`}>
          ${cloneElement(tooltip.props.content, {
            active: true,
            label: xAxis ? data[hoverIndex][xAxis.props.dataKey] : null,
            config,
            payload: bars.map(b => ({
              dataKey: b.props.dataKey,
              value: data[hoverIndex][b.props.dataKey],
              color: b.props.fill || `var(--color-${b.props.dataKey})`,
            })),
          })}
        </div>
      `}
      ${legend && html`
        <div class="au-chart-legend-wrap">
          ${cloneElement(legend.props.content, {
            config,
            payload: bars.map(b => ({ dataKey: b.props.dataKey, color: b.props.fill || `var(--color-${b.props.dataKey})` })),
          })}
        </div>
      `}
    </div>
  `;
}

export function ChartTooltipContent({ active, payload = [], label, config = {}, indicator = 'dot', hideLabel, hideIndicator, labelKey, nameKey }) {
  if (!active || !payload.length) return null;
  const displayLabel = hideLabel ? null : (labelKey ? (config[labelKey]?.label ?? label) : label);
  return html`
    <div class="au-chart-tooltip">
      ${displayLabel != null && html`<div class="au-chart-tooltip-label">${displayLabel}</div>`}
      <div class="au-chart-tooltip-rows">
        ${payload.map((item, i) => {
          const key = nameKey || item.dataKey;
          const name = config[key]?.label || key;
          return html`
            <div class="au-chart-tooltip-row" key=${i}>
              ${!hideIndicator && html`<span class=${'au-chart-tooltip-indicator au-chart-tooltip-indicator-' + indicator} style=${`background:${item.color};border-color:${item.color}`}></span>`}
              <span class="au-chart-tooltip-name">${name}</span>
              <span class="au-chart-tooltip-value">${item.value}</span>
            </div>
          `;
        })}
      </div>
    </div>
  `;
}

export function ChartLegendContent({ payload = [], config = {}, nameKey }) {
  return html`
    <div class="au-chart-legend">
      ${payload.map((item, i) => {
        const key = nameKey || item.dataKey;
        const name = config[key]?.label || key;
        return html`
          <div class="au-chart-legend-item" key=${i}>
            <span class="au-chart-legend-dot" style=${`background:${item.color}`}></span>
            <span>${name}</span>
          </div>
        `;
      })}
    </div>
  `;
}


const chartData = [
  { month: 'Enero', desktop: 186, mobile: 80 },
  { month: 'Febrero', desktop: 305, mobile: 200 },
  { month: 'Marzo', desktop: 237, mobile: 120 },
  { month: 'Abril', desktop: 73, mobile: 190 },
  { month: 'Mayo', desktop: 209, mobile: 130 },
  { month: 'Junio', desktop: 214, mobile: 140 },
];

const chartConfig = {
  desktop: { label: 'Escritorio', color: '#8b5cf6' },
  mobile: { label: 'Móvil', color: '#22d3ee' },
};

export function Demo() {
  return html`
    <div class="flex flex-col gap-2">
      <${ChartContainer} config=${chartConfig} className="au-chart-demo">
        <${BarChart} data=${chartData}>
          <${CartesianGrid} />
          <${XAxis} dataKey="month" tickMargin=${10} tickFormatter=${v => v.slice(0, 3)} />
          <${ChartTooltip} content=${html`<${ChartTooltipContent} />`} />
          <${ChartLegend} content=${html`<${ChartLegendContent} />`} />
          <${Bar} dataKey="desktop" radius=${4} />
          <${Bar} dataKey="mobile" radius=${4} />
        <//>
      <//>
    </div>
  `;
}
