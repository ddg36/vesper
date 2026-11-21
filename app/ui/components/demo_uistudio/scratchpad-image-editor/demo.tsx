import { h } from 'preact';
import { useState } from 'preact/hooks';
import { ImageViewer, SimpleImage } from '/ui/components/basics/image/Image.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DrawingBlock, copyDrawingPng } from '/ui/src/shared/DrawingBlock.tsx';

function svg(label: string, bg = '#111827', fg = '#ffffff', transparent = false, w = 320, ht = 420) {
  const body = transparent ? '' : `<rect width='${w}' height='${ht}' fill='${bg}' />`;
  const r = Math.round(Math.min(w, ht) * 0.22);
  const xml = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${ht}' viewBox='0 0 ${w} ${ht}'>${body}<circle cx='${Math.round(w / 2)}' cy='${Math.round(ht * 0.38)}' r='${r}' fill='${fg}' opacity='0.9' /><text x='${Math.round(w / 2)}' y='${Math.round(ht * 0.78)}' text-anchor='middle' font-family='sans-serif' font-size='28' fill='${fg}'>${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
}

const items: any[] = [
  { src: svg('base', '#111827'), title: 'Base', subtitle: 'viewer', meta: { mode: 'demo', seed: 1 } },
  { src: svg('sprite', '#14532d', '#ffffff', true), title: 'Sprite', subtitle: 'transparent', transparent: true, meta: { mode: 'demo', seed: 2, transparent: true } },
  { src: svg('edited', '#4c1d95'), title: 'Edited', subtitle: 'candidate', compare: { src: svg('base', '#1f2937', '#cbd5e1'), title: 'base' }, meta: { mode: 'edit', seed: 3, prompt: 'keep identity, change expression' } },
];

const thumbButton: any = { appearance: 'none', border: 0, background: 'transparent', padding: 0, margin: 0, color: 'inherit', cursor: 'pointer', display: 'block' };
const sectionTitle: any = { margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--vesper-text-dim)' };

function Section({ title, children }: any) {
  return (
    <Stack gap={2}>
      <h4 style={sectionTitle}>{title}</h4>
      {children}
    </Stack>
  );
}

type ViewerMode = 'view' | 'annotate' | 'editor' | 'editor-footer' | 'editor+annotate';

export function Demo() {
  const [viewer, setViewer] = useState<{ open: boolean; mode: ViewerMode }>({ open: false, mode: 'view' });
  const [index, setIndex] = useState(0);
  const [annotationMap, setAnnotationMap] = useState<Record<string, any[]>>({});
  const [editorData, setEditorData] = useState<Record<string, any>>({ mode: 'sketch' });

  const open = (mode: ViewerMode, i = 0) => {
    setIndex(i);
    setViewer({ open: true, mode });
  };

  const safeIndex = Math.max(0, Math.min(index, items.length - 1));
  const currentItem = items[safeIndex];
  const currentAnnotations = currentItem ? (annotationMap[currentItem.title] ?? []) : [];
  const isAnnotate = viewer.mode === 'annotate' || viewer.mode === 'editor+annotate';
  const isEditor = viewer.mode === 'editor' || viewer.mode === 'editor+annotate';
  const isFooter = viewer.mode === 'editor-footer';

  const editorBoard = (
    <Stack gap={2} style={{ width: '100%' }}>
      <Row gap={2} wrap>
        <Button size='sm' variant='outline' onClick={() => { copyDrawingPng(editorData).catch(() => {}); }}>copy png</Button>
        <Button size='sm' variant='ghost' onClick={() => setEditorData({ ...editorData, mode: 'sketch' })}>sketch</Button>
        <Button size='sm' variant='ghost' onClick={() => setEditorData({ ...editorData, mode: 'grid' })}>grid</Button>
      </Row>
      <DrawingBlock data={editorData} onChange={(d: Record<string, any>) => setEditorData(d)} />
    </Stack>
  );

  const editorSide = (
    <Stack gap={2} style={{ minWidth: 360, maxWidth: 520 }}>
      {editorBoard}
    </Stack>
  );

  const editorFooter = (
    <Stack gap={2} style={{ width: '100%', maxWidth: 900 }}>
      {editorBoard}
    </Stack>
  );

  return (
    <Stack gap={6} style={{ maxWidth: 900 }}>
      <Section title='thumbnails'>
        <Row gap={2} wrap>
          {items.map((it, i) => (
            <button key={it.title} type='button' style={thumbButton} onClick={() => open('view', i)}>
              <SimpleImage src={it.src} alt={it.title} radius='md' expandable={false} />
            </button>
          ))}
        </Row>
      </Section>

      <Section title='viewer'>
        <Row gap={2} wrap>
          <Button size='sm' variant='outline' onClick={() => open('view')}>Open viewer</Button>
        </Row>
      </Section>

      <Section title='annotate'>
        <Row gap={2} wrap>
          <Button size='sm' variant='outline' onClick={() => open('annotate')}>Open annotate</Button>
        </Row>
      </Section>

      <Section title='editor side'>
        <Row gap={2} wrap>
          <Button size='sm' variant='outline' onClick={() => open('editor')}>Open editor side</Button>
        </Row>
      </Section>

      <Section title='editor footer'>
        <Row gap={2} wrap>
          <Button size='sm' variant='outline' onClick={() => open('editor-footer')}>Open editor footer</Button>
        </Row>
      </Section>

      <Section title='editor + annotate'>
        <Row gap={2} wrap>
          <Button size='sm' variant='outline' onClick={() => open('editor+annotate')}>Open editor + annotate</Button>
        </Row>
      </Section>

      {viewer.open && (
        <ImageViewer
          open
          onOpenChange={(o: boolean) => setViewer(v => ({ ...v, open: o }))}
          items={items}
          index={safeIndex}
          onIndexChange={setIndex}
          checker={true}
          annotate={isAnnotate}
          annotations={currentAnnotations}
          onAnnotationsChange={(strokes: any[]) => { if (currentItem) setAnnotationMap(m => ({ ...m, [currentItem.title]: strokes })); }}
          side={isEditor ? editorSide : undefined}
          footer={isFooter ? editorFooter : undefined}
        />
      )}
    </Stack>
  );
}
