// Shared image-editor style controls. The chosen ink lives in DrawingState,
// never in the button: Scratchpad, UI Studio and chat all use the same look.
// Popovers are portals, so they stay usable above a clipped lightbox toolbar.
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { GRADIENT_INKS, gradientInk, INKS, type DrawingState } from './model.ts';
import { L } from './labels.ts';

const cssInk = (c: string) => c === 'currentColor' ? 'var(--vesper-text)' : c;

/** The palette SVG is monochrome and inherits the active solid ink's color.
 *  When a gradient is selected, it inherits the first stop and a tiny
 *  gradient swatch displays the complete color transition. */
export function InkPalette({ s }: { s: DrawingState }) {
  const { look } = s;
  const selectedGradient = gradientInk(look.color);
  const activeInk = selectedGradient ? selectedGradient.from : cssInk(look.color);
  return (
    <Popover className="vesper-ink-picker">
      <PopoverTrigger>
        <Button size="sm" variant="ghost" className="vesper-ink-picker-button"
          title={L('studio.d.colors')} aria-label={L('studio.d.colors')}>
          <span className="vesper-ink-picker-icon" style={{ color: activeInk }}>
            <Icon name="inkPalette" size={21} />
            <span className="vesper-ink-picker-preview" style={{ background: selectedGradient
              ? `linear-gradient(135deg, ${selectedGradient.from}, ${selectedGradient.to})`
              : activeInk }} />
          </span>
          <Icon name="chevronDown" size={12} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="vesper-ink-popover">
        <Stack gap={2}>
          <strong className="vesper-ink-section-title">{L('studio.d.colors')}</strong>
          <div className="vesper-ink-presets" role="group" aria-label={L('studio.d.solid')}>
            {INKS.map(c => (
              <button key={c} type="button"
                className={['vesper-ink-swatch', look.color === c && 'is-active'].filter(Boolean).join(' ')}
                title={c === 'currentColor' ? L('studio.d.ink') : c}
                aria-label={c === 'currentColor' ? L('studio.d.ink') : c}
                aria-pressed={look.color === c}
                onClick={() => s.setLook({ color: c })}>
                <span style={{ background: cssInk(c) }} />
              </button>
            ))}
          </div>
          <label className="vesper-ink-custom-label">
            <span>{L('studio.d.ink_custom')}</span>
            <Input type="color" className="vesper-ink-custom-input"
              value={look.color.startsWith('#') ? look.color : '#ffffff'}
              onInput={(e: Event) => s.setLook({ color: (e.currentTarget as HTMLInputElement).value })} />
          </label>
          <div className="vesper-ink-section-title">{L('studio.d.gradients')}</div>
          <div className="vesper-ink-gradients" role="group" aria-label={L('studio.d.gradients')}>
            {GRADIENT_INKS.map(g => (
              <button key={g.id} type="button"
                className={['vesper-ink-gradient', look.color === g.value && 'is-active'].filter(Boolean).join(' ')}
                style={{ background: `linear-gradient(135deg, ${g.from}, ${g.to})` }}
                title={L(`studio.d.gradient_${g.id}`)}
                aria-label={L(`studio.d.gradient_${g.id}`)}
                aria-pressed={look.color === g.value}
                onClick={() => s.setLook({ color: g.value })} />
            ))}
          </div>
          <div className="vesper-ink-section-title">{L('studio.d.effects')}</div>
          <Toggle size="sm" variant="outline" pressed={look.glow}
            onPressedChange={() => s.setLook({ glow: !look.glow })}>
            <Icon name="sparkles" size={15} />{L('studio.d.glow')}
          </Toggle>
        </Stack>
      </PopoverContent>
    </Popover>
  );
}

/** Width, opacity and dash live behind one settings icon. No third toolbar
 *  row, and no disappearance of the original drawing features. */
export function BrushSettings({ s }: { s: DrawingState }) {
  const { look } = s;
  return (
    <Popover className="vesper-brush-settings">
      <PopoverTrigger>
        <Button size="sm" variant="ghost" icon="brushSettings"
          title={L('studio.d.brush_settings')} aria-label={L('studio.d.brush_settings')} />
      </PopoverTrigger>
      <PopoverContent align="start" className="vesper-brush-popover">
        <Stack gap={3}>
          <strong className="vesper-ink-section-title">{L('studio.d.brush_settings')}</strong>
          <Stack gap={1}>
            <Row justify="between"><span>{L('studio.d.width')}</span><strong>{look.width}px</strong></Row>
            <div className="vesper-brush-slider">
              <Slider label={L('studio.d.width')} value={[look.width]} min={1} max={48}
                onValueChange={([width]) => s.setLook({ width })} />
            </div>
          </Stack>
          <Stack gap={1}>
            <Row justify="between"><span>{L('studio.d.opacity')}</span><strong>{Math.round(look.opacity * 100)}%</strong></Row>
            <div className="vesper-brush-slider">
              <Slider label={L('studio.d.opacity')} value={[Math.round(look.opacity * 100)]}
                min={8} max={100} format={v => `${v}%`}
                onValueChange={([opacity]) => s.setLook({ opacity: opacity / 100 })} />
            </div>
          </Stack>
          <Toggle size="sm" variant="outline" pressed={look.dash}
            onPressedChange={() => s.setLook({ dash: !look.dash })}>{L('studio.d.dash')}</Toggle>
        </Stack>
      </PopoverContent>
    </Popover>
  );
}
