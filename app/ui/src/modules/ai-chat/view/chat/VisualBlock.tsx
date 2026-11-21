import { useState } from 'preact/hooks';
import { NativeVisualPage } from '/ui/components/basics/visual-response/VisualPage.tsx';
import { Bar, BarChart, CartesianGrid, ChartContainer, ChartTooltip, XAxis } from '/ui/components/basics/chart/Chart.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { CodeView, type CodeRenderer } from '/ui/components/basics/markdown/Markdown.tsx';
import { parseVisualUI, type VisualBarChart, type VisualComponent, type VisualDocument, type VisualMetric, type VisualProgress, type VisualTable } from '../../scripts/chat/visualUI';
import './visual-ui.css';

const numberText = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value);
function MetricCard({ item }: { item: VisualMetric }) {
  return <div class="vesper-visual-metric"><div class="vesper-visual-metric-label">{item.label}</div><div class="vesper-visual-metric-value">{typeof item.value === 'number' ? numberText(item.value) : item.value}</div>
    {(item.change || item.note) && <div class="vesper-visual-metric-foot">{item.change && <span class={`vesper-visual-change is-${item.trend ?? 'neutral'}`}>{item.trend === 'up' ? '↑ ' : item.trend === 'down' ? '↓ ' : ''}{item.change}</span>}{item.note && <span class="vesper-visual-muted">{item.note}</span>}</div>}
  </div>;
}
function VisualTooltip({ active, payload = [], label, prefix = '', suffix = '', config = {} }: any) {
  if (!active || !payload.length) return null;
  return <div class="vesper-chart-tooltip">{label != null && <div class="vesper-chart-tooltip-label">{label}</div>}<div class="vesper-chart-tooltip-rows">{payload.map((item: any, i: number) => <div class="vesper-chart-tooltip-row" key={i}><span class="vesper-chart-tooltip-indicator vesper-chart-tooltip-indicator-dot" style={{ background: item.color, borderColor: item.color }} /><span class="vesper-chart-tooltip-name">{config[item.dataKey]?.label ?? item.dataKey}</span><span class="vesper-chart-tooltip-value">{prefix}{numberText(Number(item.value) || 0)}{suffix}</span></div>)}</div></div>;
}
function BarChartCard({ item }: { item: VisualBarChart }) {
  const [mode, setMode] = useState<'chart' | 'table'>('chart');
  const data = item.data, config = { value: { label: item.valueLabel, color: 'var(--vesper-accent)' } };
  return <section class="vesper-visual-panel"><div class="vesper-visual-panel-header"><h4>{item.title}</h4><div class="vesper-visual-switch" role="group" aria-label={item.title}>
    <Button size="sm" variant={mode === 'chart' ? 'outline' : 'ghost'} active={mode === 'chart'} icon="chart" onClick={() => setMode('chart')}>Gráfico</Button><Button size="sm" variant={mode === 'table' ? 'outline' : 'ghost'} active={mode === 'table'} icon="grid" onClick={() => setMode('table')}>Tabla</Button>
  </div></div>
    {mode === 'chart' ? <ChartContainer config={config} className="vesper-chat-visual-chart"><BarChart data={data.map(d => ({ label: d.label, value: d.value }))}>{[
      <CartesianGrid key="grid" />, <XAxis key="x" dataKey="label" tickMargin={10} />, <ChartTooltip key="tip" content={<VisualTooltip prefix={item.valuePrefix ?? ''} suffix={item.valueSuffix ?? ''} />} />, <Bar key="bar" dataKey="value" radius={4} />,
    ]}</BarChart></ChartContainer> : <Table><TableHeader><TableRow><TableHead>Etiqueta</TableHead><TableHead className="is-number">{item.valueLabel}</TableHead></TableRow></TableHeader><TableBody>{data.map((row, i) => <TableRow key={i}><TableCell>{row.label}</TableCell><TableCell className="is-number">{item.valuePrefix ?? ''}{numberText(row.value)}{item.valueSuffix ?? ''}</TableCell></TableRow>)}</TableBody></Table>}
  </section>;
}
function TableCard({ item }: { item: VisualTable }) {
  return <section class="vesper-visual-panel">{item.title && <h4>{item.title}</h4>}<Table><TableHeader><TableRow>{item.columns.map(col => <TableHead key={col.key} className={col.align === 'right' ? 'is-number' : ''} style={{ textAlign: col.align }}>{col.label}</TableHead>)}</TableRow></TableHeader><TableBody>{item.rows.map((row, i) => <TableRow key={i}>{item.columns.map(col => <TableCell key={col.key} className={col.align === 'right' ? 'is-number' : ''} style={{ textAlign: col.align }}>{row[col.key] === null ? '—' : String(row[col.key] ?? '')}</TableCell>)}</TableRow>)}</TableBody></Table></section>;
}
function ProgressCard({ item }: { item: VisualProgress }) {
  const percent = Math.max(0, Math.min(100, item.value / item.max * 100));
  return <section class="vesper-visual-panel vesper-visual-progress"><div class="vesper-visual-panel-header"><h4>{item.title}</h4><strong>{Math.round(percent)}%</strong></div>{item.label && <div class="vesper-visual-muted">{item.label}</div>}<div class="vesper-visual-progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={item.max} aria-valuenow={item.value} aria-label={item.title}><div style={{ width: `${percent}%` }} /></div>{item.note && <div class="vesper-visual-muted">{item.note}</div>}</section>;
}
function ComponentView({ item }: { item: VisualComponent }) {
  switch (item.type) { case 'metric': return <MetricCard item={item} />; case 'bar-chart': return <BarChartCard item={item} />; case 'table': return <TableCard item={item} />; case 'progress': return <ProgressCard item={item} />; }
}
function VisualDashboard({ document }: { document: VisualDocument }) {
  const metrics = document.components.filter((item): item is VisualMetric => item.type === 'metric');
  const rest = document.components.filter(item => item.type !== 'metric');
  return <section class="vesper-visual-ui" aria-label={document.title ?? 'Visual response'}>{(document.title || document.description) && <header class="vesper-visual-heading">{document.title && <h3>{document.title}</h3>}{document.description && <p>{document.description}</p>}</header>}{metrics.length > 0 && <div class="vesper-visual-metrics">{metrics.map((item, i) => <MetricCard key={`${item.label}-${i}`} item={item} />)}</div>}<div class="vesper-visual-content">{rest.map((item, i) => <ComponentView key={`${item.type}-${i}`} item={item} />)}</div></section>;
}
/** Only fenced vesper-ui JSON is drawn as native UI; invalid input stays code. */
export const visualUIBlocks: CodeRenderer = (lang, text) => {
  if (lang !== 'vesper-ui') return null;
  const document = parseVisualUI(text);
  return document?.version === 2 ? <NativeVisualPage document={document} />
    : document ? <VisualDashboard document={document} /> : <CodeView lang={lang} text={text} />;
};
