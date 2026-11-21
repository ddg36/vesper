// Demo del componente Toolkits — 4 modos:
// 1. Compact (scratchpad block): drawing stage dentro de CollapsibleBlock overlay
// 2. Full (UI Studio): drawing stage completo directo
// 3. Image Editor: imagen de preview arriba + herramientas encima + herramientas imagen abajo
// 4. Dot grid: la pizarra de texto (celdas, selección libre, formas)

import { useState } from 'preact/hooks';
import { h } from 'preact';
import { Collapsible, CollapsibleBlock, CollapsibleTrigger, CollapsibleContent } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Drawing, ImageEditor } from './toolkits.tsx';
import { DotGrid, type GridMeta } from './DotGrid.tsx';
import { blankGrid } from './dotgrid.ts';

const tools = <><Button iconOnly size="sm" variant="ghost" icon="arrowUp" title="Move up" /><Button iconOnly size="sm" variant="ghost" icon="copy" title="Duplicate" /><Button iconOnly size="sm" variant="ghost" icon="close" title="Delete" /></>;

function Section({ title, children }: any) {
  return (
    <Stack gap={2}>
      <h4 style={{ margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--vesper-text-dim)' }}>{title}</h4>
      {children}
    </Stack>
  );
}

export function Demo() {
  const [open, setOpen] = useState(false);
  const [grid, setGrid] = useState(blankGrid());
  const [meta, setMeta] = useState<GridMeta>({});

  return (
    <Stack gap={6}>
      {/* Collapsible wrapper similar al demo de collapsible */}
      <Collapsible open={open} onOpenChange={setOpen} className="vesper-collapsible-demo">
        <Row gap={0} justify="between" className="vesper-collapsible-demo-header">
          <span>Toolkits Drawing Editor</span>
          <CollapsibleTrigger>{open ? 'Hide' : 'Show all'}</CollapsibleTrigger>
        </Row>
        <CollapsibleContent>
          <Stack gap={6}>
            {/* Modo 1: Compact — DENTRO de CollapsibleBlock overlay (solo scratchpad) */}
            <Section title="compact — scratchpad block mode (overlay variant)">
              <CollapsibleBlock variant="overlay" number={1} type="Drawing" icon="pen" tone="media" actions={tools}>
                <div style={{ height: 300, overflow: 'hidden' }}>
                  <Drawing compact />
                </div>
              </CollapsibleBlock>
            </Section>

            {/* Modo 2: Full — UI Studio directo (sin CollapsibleBlock) */}
            <Section title="full — UI Studio mode">
              <div style={{ height: 500, overflow: 'hidden' }}>
                <Drawing />
              </div>
            </Section>

            {/* Modo 3: Image Editor — preview arriba, herramientas encima, herramientas imagen abajo */}
            <Section title="image editor — preview abierta (sin clic)">
              <div style={{ height: 500, overflow: 'hidden' }}>
                <ImageEditor src="data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300'%3E%3Crect width='400' height='300' fill='%23111827'/%3E%3Ccircle cx='200' cy='120' r='60' fill='%233b82f6'/%3E%3Ctext x='200' y='220' text-anchor='middle' fill='%23ffffff' font-size='24' font-family='sans-serif'%3EImage Preview%3C/text%3E%3C/svg%3E" />
              </div>
            </Section>

            {/* Modo 4: Dot grid — la pizarra de texto, con selección libre y formas */}
            <Section title="dot grid — text whiteboard">
              <DotGrid grid={grid} onChange={setGrid} meta={meta} onMeta={patch => setMeta({ ...meta, ...patch })} />
            </Section>
          </Stack>
        </CollapsibleContent>
      </Collapsible>
    </Stack>
  );
}
