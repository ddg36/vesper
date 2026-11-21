// Presentación única del panel de opciones: Atelier y Cinema comparten aspecto,
// pero cada uno posee estados, presets y acciones independientes.
import { h, type ComponentChildren } from 'preact';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Carousel, CarouselContent, CarouselItem, CarouselPrevious, CarouselNext } from '/ui/components/basics/carousel/Carousel.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import './forge-options.css';

export type ForgePreset = { readonly name: string; readonly detail: string; readonly w: number; readonly h: number };

export function ForgeSection({ children, className = '', gap = 2 }: {
  children: ComponentChildren; className?: string; gap?: number;
}) {
  return <Stack gap={gap as any} className={['vesper-forge-section', className].filter(Boolean).join(' ')}>
    {children}
  </Stack>;
}

export function ForgeLabel({ children, className = '' }: {
  children: ComponentChildren; className?: string;
}) {
  return <span className={['vesper-forge-label', className].filter(Boolean).join(' ')}>{children}</span>;
}

// Referencias de imagen o vídeo: la misma presentación, con acciones propias
// de cada módulo inyectadas desde sus controladores respectivos.
export function ForgeReferenceRow({
  preview, label, children,
}: {
  preview: ComponentChildren; label: string; children?: ComponentChildren;
}) {
  return <Row gap={2} align="center" className="vesper-forge-reference-row">
    <span className="vesper-forge-reference-thumb">{preview}</span>
    <Stack gap={1} grow>
      <TypographyMuted style={{ fontSize: 11 }}>{label}</TypographyMuted>
      {children}
    </Stack>
  </Row>;
}

export function ForgeReferenceEmpty({
  title = '+ Subir Imagen', description = 'Arrastra o clic para cargar base',
}: { title?: string; description?: string }) {
  return <Stack gap={1} align="center" w="fill">
    <Badge variant="outline">{title}</Badge>
    <TypographyMuted style={{ fontSize: 11 }}>{description}</TypographyMuted>
  </Stack>;
}

export function ForgeSliderRow({
  label, value, unit = '', min, max, step, onChange, disabled = false, axisWidth = 40,
}: {
  label: string; value: number; unit?: string; min: number; max: number; step: number;
  onChange: (value: number) => void; disabled?: boolean; axisWidth?: number;
}) {
  return <Row gap={2} align="center">
    <span className="vesper-forge-slider-label" style={{ minWidth: axisWidth }}>{label}</span>
    <Slider min={min} max={max} step={step} value={[value]} label={label}
      disabled={disabled} onValueChange={([next]: number[]) => onChange(next)} />
    <Badge variant="outline">{value}{unit}</Badge>
  </Row>;
}

export function ForgeDimensions({
  presets, aspect, width, height,
  onAspectChange, onDimensionChange, onWidthChange, onHeightChange,
  min = 512, max = 1536, step = 32, manual = true,
}: {
  presets: readonly ForgePreset[]; aspect: string; width: number; height: number;
  onAspectChange: (aspect: string) => void;
  onDimensionChange: (w: number, h: number) => void;
  onWidthChange: (w: number) => void; onHeightChange: (h: number) => void;
  min?: number; max?: number; step?: number; manual?: boolean;
}) {
  const ratios = [...new Set(presets.map(p => p.detail))];
  const resolutions = presets.filter(p => p.detail === aspect);
  return <ForgeSection className="vesper-forge-dimension-section">
    <div className="vesper-forge-aspect-row">
      <div className="vesper-forge-aspect-icon" title="Relación de aspecto">
        <Icon name="viewports" size={24} />
      </div>
      <div className="vesper-forge-aspect-picker">
        <span className="vesper-forge-dimension-caption">Aspecto</span>
        <Carousel className="vesper-forge-dimension-carousel vesper-forge-aspect-carousel">
          <CarouselPrevious />
          <CarouselContent>
            {ratios.map(ratio => <CarouselItem key={ratio} className="vesper-forge-dimension-item">
              <Button size="xs" variant="ghost" className="vesper-forge-aspect-choice"
                active={aspect === ratio} aria-label={`Aspecto ${ratio}`}
                onClick={() => {
                  onAspectChange(ratio);
                  const first = presets.find(p => p.detail === ratio);
                  if (first) onDimensionChange(first.w, first.h);
                }}>{ratio}</Button>
            </CarouselItem>)}
          </CarouselContent>
          <CarouselNext />
        </Carousel>
      </div>
    </div>
    <div className="vesper-forge-resolution-row">
      <span className="vesper-forge-dimension-caption">Resolución</span>
      <Carousel key={aspect} className="vesper-forge-dimension-carousel vesper-forge-resolution-carousel">
        <CarouselPrevious />
        <CarouselContent>
          {resolutions.map(preset => <CarouselItem key={`${preset.name}-${preset.w}x${preset.h}`}
            className="vesper-forge-dimension-item">
            <Button size="xs" variant="ghost" className="vesper-forge-resolution-choice"
              active={width === preset.w && height === preset.h}
              title={preset.name}
              aria-label={`${preset.name}: ${preset.w} por ${preset.h} píxeles`}
              onClick={() => onDimensionChange(preset.w, preset.h)}>
              {preset.w}×{preset.h}
            </Button>
          </CarouselItem>)}
        </CarouselContent>
        <CarouselNext />
      </Carousel>
    </div>
    {manual && <div className="vesper-forge-dimension-manual">
      <ForgeSliderRow label="W" value={width} min={min} max={max} step={step}
        axisWidth={18} onChange={onWidthChange} />
      <ForgeSliderRow label="H" value={height} min={min} max={max} step={step}
        axisWidth={18} onChange={onHeightChange} />
    </div>}
  </ForgeSection>;
}
