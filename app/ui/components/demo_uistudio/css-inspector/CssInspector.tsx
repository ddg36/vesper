// Hand-made CSS visual inspector. Data in via props; changes out via callbacks.
// No app services, persistence or direct source-file mutations live here.
import { h } from 'preact';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import './css-inspector.css';

export interface CssVisualStyle {
  background: string;
  color: string;
  padding: number;
  radius: number;
  fontSize: number;
}
export interface CssInspection {
  selector: string;
  file?: string;
  lines?: string;
  uses?: number;
  rules?: string[];
}
export function CssInspector({ target, value, onChange, onAsk, onReset, compact = false }: {
  target: CssInspection;
  value: CssVisualStyle;
  onChange: (next: CssVisualStyle) => void;
  onAsk?: (prompt: string) => void;
  onReset?: () => void;
  compact?: boolean;
}) {
  const change = (key: keyof CssVisualStyle, next: string | number) => onChange({ ...value, [key]: next });
  return (
    <Stack gap={compact ? 2 : 3} className={`vesper-handmade-css-inspector${compact ? ' is-compact' : ''}`}> 
      <Row gap={2} align="center">
        <Icon name="palette" size={17} />
        <strong>CSS Inspector</strong>
        {!compact && <span className="vesper-handmade-css-subtitle">Visual styles</span>}
      </Row>
      <section className="vesper-handmade-css-target">
        <strong>{target.selector}</strong>
        <span>{target.file ?? 'style.css'}{target.lines ? ` · ${target.lines}` : ''}</span>
      </section>
      <div className="vesper-handmade-css-fields">
        <label className="vesper-handmade-css-field">
          <span>Background</span>
          <span className="vesper-handmade-css-value"><Input type="color" value={value.background} onInput={(e: any) => change('background', e.currentTarget.value)} aria-label="Background color" /><code>{value.background}</code></span>
        </label>
        <label className="vesper-handmade-css-field">
          <span>Text color</span>
          <span className="vesper-handmade-css-value"><Input type="color" value={value.color} onInput={(e: any) => change('color', e.currentTarget.value)} aria-label="Text color" /><code>{value.color}</code></span>
        </label>
        {([
          ['padding', 'Padding', 0, 40],
          ['radius', 'Corner radius', 0, 32],
          ['fontSize', 'Font size', 11, 28],
        ] as const).map(([key, label, min, max]) => <label className="vesper-handmade-css-range" key={key}>
          <span>{label}<strong>{value[key]}px</strong></span>
          <Slider value={[value[key]]} min={min} max={max} step={1} label={label} format={v => `${v}px`} onValueChange={v => change(key, v[0])} />
        </label>)}
      </div>
      <Row gap={2} align="center">
        {onReset && <Button size="sm" variant="outline" icon="refresh" title="Reset style changes" onClick={onReset}>{compact ? null : 'Reset'}</Button>}
        {onAsk && <Button size="sm" variant="ghost" icon="spark" title="Ask AI about this rule" onClick={() => onAsk(`Improve the CSS of ${target.selector} in ${target.file ?? 'style.css'} without altering unrelated selectors.`)}>{compact ? null : 'Ask AI'}</Button>}
      </Row>
      {!compact && <p className="vesper-handmade-css-hint">Changes are preview-only until the host application applies them to the source file.</p>}
    </Stack>
  );
}
