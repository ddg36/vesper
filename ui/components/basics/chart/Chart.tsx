import { h } from 'preact';
import { useState, useRef, useEffect } from 'preact/hooks';
import { cloneElement } from 'preact';
import './chart.css';

// No Recharts here (no npm/bundler) -- own native SVG. Covers the
// same as the real doc walkthrough (bars + grid + axis + tooltip +
// legend), not all of Recharts. Line/Pie/etc are left out, same as RTL in
// the earlier components: infrastructure limitation, not an oversight.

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

  return <div ref={ref} class={['vesper-chart-container', className].filter(Boolean).join(' ')} style={cssVars}>
      {size.width > 0 && size.height > 0 ? cloned : null}
    </div>;
}

// Config markers -- BarChart reads their props, never renders them
// directly (that's why they return null if someone mounts them loose).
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
  // The SVG can only occupy what's left after the legend -- if we use
  // the full `height` of the container here, the total content becomes
  // taller than measured, the container (with min-height, not fixed height)
  // grows to fit it, the ResizeObserver fires again with a
  // larger number, and so on in an infinite loop.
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

  return <div class="vesper-chart" onMouseLeave={() => setHoverIndex(null)}>
      <svg width="100%" height={svgHeight} viewBox={`0 0 ${width} ${svgHeight}`} preserveAspectRatio="none">
        <g transform={`translate(${margin.left},${margin.top})`}>
          {gridLines.map((y, i) => <line key={i} x1="0" y1={y} x2={innerW} y2={y} class="vesper-chart-grid-line" />)}
          {data.map((d, gi) => <g key={gi} transform={`translate(${gi * groupWidth},0)`} onMouseEnter={() => setHoverIndex(gi)}>
              <rect x="0" y="0" width={groupWidth} height={innerH} fill="transparent" />
              {bars.map((b, bi) => {
                const val = Number(d[b.props.dataKey]) || 0;
                const by = yFor(val);
                const bh = innerH - by;
                const fill = b.props.fill || `var(--color-${b.props.dataKey})`;
                return <rect
                    key={bi}
                    x={barGap + bi * barWidth}
                    y={by}
                    width={Math.max(0, barWidth - 2)}
                    height={Math.max(0, bh)}
                    rx={b.props.radius}
                    fill={fill}
                    stroke={`color-mix(in srgb, ${fill} 55%, black)`}
                    stroke-width="1"
                    class={['vesper-chart-bar', hoverIndex === gi && 'vesper-chart-bar-hover'].filter(Boolean).join(' ')}
                  />
                ;
              })}
            </g>
          )}
        </g>
        {xAxis && <g transform={`translate(${margin.left},${margin.top + innerH + xAxis.props.tickMargin})`}>
            {data.map((d, gi) => {
              const raw = String(d[xAxis.props.dataKey] ?? '');
              const label = xAxis.props.tickFormatter ? xAxis.props.tickFormatter(raw) : raw;
              return <text key={gi} x={gi * groupWidth + groupWidth / 2} y="0" text-anchor="middle" class="vesper-chart-tick">{label}</text>;
            })}
          </g>
        }
      </svg>
      {tooltip && hoverIndex != null && <div class="vesper-chart-tooltip-wrap" style={{ left: `${((hoverIndex + 0.5) / data.length) * 100}%` }}>
          {cloneElement(tooltip.props.content, {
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
      }
      {legend && <div class="vesper-chart-legend-wrap">
          {cloneElement(legend.props.content, {
            config,
            payload: bars.map(b => ({ dataKey: b.props.dataKey, color: b.props.fill || `var(--color-${b.props.dataKey})` })),
          })}
        </div>
      }
    </div>
  ;
}

export function ChartTooltipContent({ active, payload = [], label, config = {}, indicator = 'dot', hideLabel, hideIndicator, labelKey, nameKey }) {
  if (!active || !payload.length) return null;
  const displayLabel = hideLabel ? null : (labelKey ? (config[labelKey]?.label ?? label) : label);
  return <div class="vesper-chart-tooltip">
      {displayLabel != null && <div class="vesper-chart-tooltip-label">{displayLabel}</div>}
      <div class="vesper-chart-tooltip-rows">
        {payload.map((item, i) => {
          const key = nameKey || item.dataKey;
          const name = config[key]?.label || key;
          return <div class="vesper-chart-tooltip-row" key={i}>
              {!hideIndicator && <span class={'vesper-chart-tooltip-indicator vesper-chart-tooltip-indicator-' + indicator} style={{background: item.color, borderColor: item.color}}></span>}
              <span class="vesper-chart-tooltip-name">{name}</span>
              <span class="vesper-chart-tooltip-value">{item.value}</span>
            </div>
          ;
        })}
      </div>
    </div>
  ;
}

export function ChartLegendContent({ payload = [], config = {}, nameKey }) {
  return <div class="vesper-chart-legend">
      {payload.map((item, i) => {
        const key = nameKey || item.dataKey;
        const name = config[key]?.label || key;
        return (
          <div class="vesper-chart-legend-item" key={i}>
            <span class="vesper-chart-legend-dot" style={{background: item.color}}></span>
            <span>{name}</span>
          </div>
        );
      })}
    </div>
  ;
}
