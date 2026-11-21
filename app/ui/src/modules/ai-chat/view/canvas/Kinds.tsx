// How the Canvas draws files that are not a page: a document, slides, a CSV
// (table or chart), a Mermaid diagram, a gallery of images. Each one is
// drawn from the file as it is; the agent edits the file.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Bar, BarChart, CartesianGrid, ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, XAxis } from '/ui/components/basics/chart/Chart.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { LightboxImage } from '/ui/components/basics/lightbox/Lightbox.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '/ui/components/basics/table/Table.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { t } from '../../../../i18n';
import { type CanvasFile, nameOf } from '../../scripts/canvas/files';
import { numberColumns, parseCsv, slidesOf } from '../../scripts/canvas/kinds';
import { mermaidBlocks } from '../chat/Mermaid';

export function DocView({ text }: { text: string }) {
  return <Stack gap={0} grow minH={0} overflow="scroll" className="vesper-canvas-doc"><Markdown text={text} code={mermaidBlocks} /></Stack>;
}

export function SlidesView({ text }: { text: string }) {
  const slides = slidesOf(text);
  const [at, setAt] = useState(0);
  const i = Math.min(at, Math.max(0, slides.length - 1));
  const go = (n: number) => setAt(Math.max(0, Math.min(slides.length - 1, n)));
  return (
    <Stack gap={0} grow minH={0} className="vesper-canvas-deck" tabIndex={0} onKeyDown={(e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go(i + 1);
      if (e.key === 'ArrowLeft') go(i - 1);
    }}>
      <Stack gap={0} grow minH={0} justify="center" overflow="scroll" className="vesper-canvas-slide"><Markdown text={slides[i] ?? ''} code={mermaidBlocks} /></Stack>
      <Row gap={2} className="vesper-canvas-deck-bar">
        <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" title={t('canvas.slide_previous')} disabled={i === 0} onClick={() => go(i - 1)} />
        <Row gap={1}>
          {slides.map((_, n) => (
            <button key={n} type="button" class={`vesper-canvas-deck-dot${n === i ? ' is-on' : ''}`} aria-label={t('canvas.slide_n', { n: n + 1 })} onClick={() => go(n)} />
          ))}
        </Row>
        <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t('canvas.slide_next')} disabled={i >= slides.length - 1} onClick={() => go(i + 1)} />
        <Spacer />
        <span class="vesper-canvas-muted">{t('canvas.slide_of', { n: i + 1, total: slides.length })}</span>
      </Row>
    </Stack>
  );
}

const SERIES = ['var(--vesper-accent)', 'var(--vesper-info)', 'var(--vesper-success)', 'var(--vesper-warning)'];

export function CsvView({ text }: { text: string }) {
  const rows = parseCsv(text);
  const numbers = numberColumns(rows);
  const [as, setAs] = useState<'table' | 'chart'>('table');
  if (!rows.length) return <div class="vesper-canvas-muted">{t('canvas.empty_file')}</div>;
  const [head, ...body] = rows;
  const label = head.findIndex((_, i) => !numbers.includes(i));
  const data = body.map(r => Object.fromEntries(head.map((h, i) => [h, numbers.includes(i) ? Number(r[i]) : r[i]])));
  const config = Object.fromEntries(numbers.map((i, n) => [head[i], { label: head[i], color: SERIES[n % SERIES.length] }]));
  return (
    <Stack gap={2} grow minH={0} overflow="scroll" className="vesper-canvas-data">
      {numbers.length > 0 && label >= 0 && (
        <ToggleGroup value={as} onValueChange={(v: 'table' | 'chart') => v && setAs(v)}>
          <ToggleGroupItem value="table" icon="grid"><span>{t('canvas.as_table')}</span></ToggleGroupItem>
          <ToggleGroupItem value="chart" icon="chart"><span>{t('canvas.as_chart')}</span></ToggleGroupItem>
        </ToggleGroup>
      )}
      {as === 'chart' && numbers.length > 0 && label >= 0 ? (
        <ChartContainer config={config} className="vesper-canvas-chart">
          {/* One flat list: BarChart finds its parts among its direct children. */}
          <BarChart data={data}>{[
            <CartesianGrid key="grid" />,
            <XAxis key="x" dataKey={head[label]} tickMargin={10} />,
            <ChartTooltip key="tip" content={<ChartTooltipContent />} />,
            <ChartLegend key="legend" content={<ChartLegendContent />} />,
            ...numbers.map(i => <Bar key={i} dataKey={head[i]} radius={4} />),
          ]}</BarChart>
        </ChartContainer>
      ) : (
        <Table>
          <TableHeader><TableRow>{head.map((h, i) => <TableHead key={i} className={numbers.includes(i) ? 'is-number' : ''}>{h}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {body.map((r, n) => <TableRow key={n}>{head.map((_, i) => <TableCell key={i} className={numbers.includes(i) ? 'is-number' : ''}>{r[i]}</TableCell>)}</TableRow>)}
          </TableBody>
        </Table>
      )}
    </Stack>
  );
}

export function DiagramView({ text }: { text: string }) {
  return <Stack gap={0} grow minH={0} overflow="scroll" align="center" justify="center" className="vesper-canvas-diagram">{mermaidBlocks('mermaid', text)}</Stack>;
}

export function GalleryView({ files }: { files: CanvasFile[] }) {
  return (
    <div class="vesper-canvas-gallery">
      {files.map(f => (
        <Stack as="figure" gap={1} key={f.path} className="vesper-canvas-shot">
          <LightboxImage src={f.text} alt={nameOf(f.path)} title={nameOf(f.path)} />
          <Row as="figcaption" gap={1}>{nameOf(f.path)}{f.changed && <span class="vesper-canvas-dot" title={t('canvas.changed')} />}</Row>
        </Stack>
      ))}
    </div>
  );
}
