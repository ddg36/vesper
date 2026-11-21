import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Image, ImageSrc, ImageFallback, ImageBadge, ImageInline, ImageAttachment, ImageGroup, SimpleImage, ImageExpandable, ImageViewer, ImageFilmstrip, ImageMetaPanel, ImageCompareSlider } from './Image.tsx';
import { Sketch } from '../sketch/Sketch.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

function svg(label: string, bg = '#111827', fg = '#ffffff', transparent = false, w = 320, h = 420) {
  const body = transparent ? '' : `<rect width='${w}' height='${h}' fill='${bg}' />`;
  const r = Math.round(Math.min(w, h) * 0.22);
  const xml = `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='0 0 ${w} ${h}'>${body}<circle cx='${Math.round(w / 2)}' cy='${Math.round(h * 0.38)}' r='${r}' fill='${fg}' opacity='0.9' /><text x='${Math.round(w / 2)}' y='${Math.round(h * 0.78)}' text-anchor='middle' font-family='sans-serif' font-size='28' fill='${fg}'>${label}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`;
}

const FULL_PROMPT = 'a serene anime girl, mint hair, red eyes, soft rim light, simple dark background, visual novel sprite';

const gallery: any[] = [
  { src: svg('expand', '#111827'), title: 'Expand', subtitle: 'default', badge: '≈128', meta: { mode: 'demo', seed: 0 } },
  { src: svg('static', '#172554'), title: 'Static', subtitle: 'default', badge: '≈96', meta: { mode: 'demo', seed: 1 } },
  { src: '/clipboard-demo.png', title: 'Clipboard', subtitle: 'real image', badge: '≈60k', meta: { mode: 'clipboard', seed: 2 } },
  { src: svg('alpha', '#111827'), title: 'Alpha', subtitle: 'first', badge: '≈96', meta: { mode: 'demo', seed: 3 } },
  { src: svg('beta', '#172554'), title: 'Beta', subtitle: 'second', meta: { mode: 'demo', seed: 4 } },
  { src: svg('gamma', '#14532d', '#ffffff', true), title: 'Gamma', subtitle: 'transparent', meta: { mode: 'demo', seed: 5, transparent: true } },
  { src: svg('delta', '#4c1d95'), title: 'Delta', subtitle: 'edited', compare: { src: svg('delta base', '#1f2937', '#cbd5e1'), title: 'base' }, meta: { mode: 'edited', seed: 6, prompt: FULL_PROMPT } },
];

const sectionTitle: any = { margin: 0, fontSize: 12, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--vesper-text-dim)' };

function Section({ title, children }: any) {
  return (
    <Stack gap={2}>
      <h4 style={sectionTitle}>{title}</h4>
      {children}
    </Stack>
  );
}

function DrawLayer({ ctx }: any) {
  const sketchStrokes = (ctx.strokes ?? []).map((s: any) => (s.points ?? []).map((v: number) => v * 10));

  const addStroke = (points: number[]) => {
    const scaled = points.map((v: number) => Number((v / 10).toFixed(2)));
    ctx.setStrokes([
      ...(ctx.strokes ?? []),
      {
        id: Math.random().toString(36).slice(2, 10),
        tool: ctx.tool === 'eraser' ? 'pen' : ctx.tool,
        color: ctx.color,
        width: ctx.width,
        points: scaled,
      },
    ]);
  };

  return (
    <>
      <div class='vesper-image-draw-controls'>
        <button type='button' class={ctx.active ? 'is-active' : ''} onClick={() => ctx.setActive(!ctx.active)}>
          {ctx.active ? 'stop' : 'draw'}
        </button>
        <button type='button' class={ctx.tool === 'pen' ? 'is-active' : ''} onClick={() => ctx.setTool('pen')}>pen</button>
        <button type='button' class={ctx.tool === 'marker' ? 'is-active' : ''} onClick={() => ctx.setTool('marker')}>marker</button>
        <input class='vesper-image-annotate-color' type='color' value={ctx.color} title='Color' onInput={(e: any) => ctx.setColor(e.currentTarget.value)} />
        <input class='vesper-image-annotate-range' type='range' min='1' max='20' value={ctx.width} title='Width' onInput={(e: any) => ctx.setWidth(Number(e.currentTarget.value))} />
        <button type='button' title='Undo' disabled={!ctx.canUndo} onClick={ctx.undo}>undo</button>
        <button type='button' title='Clear' disabled={!(ctx.strokes ?? []).length} onClick={ctx.clear}>clear</button>
      </div>

      <div class={['vesper-image-draw-sketch', ctx.active ? 'is-active' : ''].filter(Boolean).join(' ')}>
        <Sketch
          strokes={sketchStrokes}
          onStroke={addStroke}
          width={1000}
          height={1000}
          color={ctx.tool === 'marker' ? ctx.color + '99' : ctx.color}
          brush={ctx.width * 12}
          label='draw layer'
          preserveAspectRatio='none'
        />
      </div>
    </>
  );
}
export function Demo() {
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [annoOpen, setAnnoOpen] = useState(false);
  const [drawOpen, setDrawOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiStatus, setAiStatus] = useState('idle');
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiProgress, setAiProgress] = useState(0);
  const [aiImage, setAiImage] = useState(svg('base', '#0f172a', '#e2e8f0'));
  const timers = useRef<number[]>([]);

  const clearTimers = () => {
    timers.current.forEach((id) => { window.clearTimeout(id); window.clearInterval(id); });
    timers.current = [];
  };

  useEffect(() => () => clearTimers(), []);

  const writePrompt = () => {
    clearTimers();
    setAiStatus('writing-prompt');
    setAiPrompt('');
    setAiProgress(8);
    let i = 0;
    const id = window.setInterval(() => {
      i += 4;
      setAiPrompt(FULL_PROMPT.slice(0, i));
      setAiProgress(Math.min(48, 8 + i));
      if (i >= FULL_PROMPT.length) {
        window.clearInterval(id);
        setAiStatus('idle');
        setAiProgress(52);
      }
    }, 35);
    timers.current.push(id);
  };

  const drawImage = () => {
    clearTimers();
    setAiStatus('drawing-image');
    setAiProgress(58);
    const id = window.setTimeout(() => {
      setAiImage(svg('generated', '#052e16', '#86efac'));
      setAiStatus('done');
      setAiProgress(100);
      const id2 = window.setTimeout(() => setAiStatus('idle'), 1200);
      timers.current.push(id2);
    }, 1400);
    timers.current.push(id);
  };

  const runPipeline = () => {
    writePrompt();
    const id = window.setTimeout(() => drawImage(), 1700);
    timers.current.push(id);
  };

  const aiStatusText = aiStatus === 'writing-prompt' ? 'Writing prompt' : aiStatus === 'drawing-image' ? 'Drawing image' : aiStatus === 'done' ? 'Done' : '';
  const aiItem: any = { src: aiImage, title: 'AI', subtitle: aiStatusText || 'Ready', streamText: aiPrompt, progress: aiProgress, meta: { prompt: aiPrompt || '-', negative: 'lowres, bad hands, watermark', seed: 4242, steps: 24 }, compare: { src: svg('reference', '#1f2937', '#cbd5e1'), title: 'reference' } };
  aiItem.status = aiStatus;
  aiItem.statusText = aiStatusText;
  const aiItems: any[] = [aiItem];
  const aiActions = (
    <Row gap={2} wrap>
      <button type='button' class='vesper-demo-button' onClick={writePrompt}>Prompt</button>
      <button type='button' class='vesper-demo-button' onClick={drawImage}>Image</button>
      <button type='button' class='vesper-demo-button' onClick={runPipeline}>Run</button>
    </Row>
  );
  const aiSide = (
    <Stack gap={2} style={{ minWidth: 260 }}>
      <textarea class='vesper-demo-textarea' aria-label='prompt' placeholder='prompt' value={aiPrompt} onInput={(e: any) => setAiPrompt(e.currentTarget.value)} />
      <ImageMetaPanel item={aiItems[0]} />
    </Stack>
  );

  return (
    <Stack gap={6} style={{ maxWidth: 880 }}>
      <Section title='default'>
        <Row gap={3} wrap>
          <ImageExpandable src={svg('expand', '#111827')} alt='Expand' radius='md' tokens={128} />
          <SimpleImage src={svg('static', '#172554')} alt='Static' radius='md' expandable={false} tokens={96} />
          {/* Imagen real del clipboard */}
          <SimpleImage src='/clipboard-demo.png' alt='Clipboard' radius='md' expandable={true} />
        </Row>
      </Section>

      <Section title='inline chip'>
        <div class='vesper-demo-prose'>
          lorem ipsum <ImageInline src={svg('image 1', '#0f172a', '#e2e8f0')} name='image1' tokens={128} /> lorem <ImageInline src={svg('image 2', '#111827', '#cbd5e1')} name='image2' tokens={96} /> dolor sit amet
        </div>
      </Section>

      <Section title='attachment'>
        <div class='vesper-demo-prose'>
          composer text with <ImageAttachment src={svg('attach 1', '#172554')} name='attach.png' sizeLabel='≈128' expandable={true} /> and <ImageAttachment src={svg('attach 2', '#1e1b4b')} name='attach2.png' sizeLabel='≈96' expandable={true} /> attached
        </div>
      </Section>

      <Section title='group'>
        <ImageGroup columns={4} gap={2}>
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <Image key={i} variant='default' aspect='1' radius='md' expandable={true} src={svg(`grid ${i}`, '#111827')} alt={`grid ${i}`}>
              <ImageSrc src={svg(`grid ${i}`, '#111827')} alt={`grid ${i}`} />
              <ImageFallback>{i}</ImageFallback>
              <ImageBadge variant='token'>≈{80 + i * 8}</ImageBadge>
            </Image>
          ))}
        </ImageGroup>
      </Section>

      <Section title='group scroll'>
        <ImageGroup columns={4} gap={2} scroll={true}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (
            <SimpleImage key={i} src={svg(`scroll ${i}`, '#111827')} alt={`scroll ${i}`} radius='md' expandable={false} className='vesper-demo-thumb' />
          ))}
        </ImageGroup>
      </Section>

      <Section title='sprite'>
        <Row gap={4} align='end' style={{ height: 180 }}>
          {['a', 'b', 'c'].map((seed) => (
            <Image key={seed} variant='sprite' fit='contain'>
              <ImageSrc src={svg(seed, '#0f172a', '#a7f3d0', true, 160, 240)} alt='' />
            </Image>
          ))}
        </Row>
      </Section>

      <Section title='viewer'>
        <Row gap={2} wrap>
          {gallery.map((g, i) => (
            <button key={g.title} type='button' class='vesper-demo-thumb-button' onClick={() => { setViewerIndex(i); setViewerOpen(true); }}>
              <SimpleImage src={g.src} alt={g.title} radius='md' expandable={false} className='vesper-demo-thumb' />
            </button>
          ))}
        </Row>
        {viewerOpen && <ImageViewer open onOpenChange={setViewerOpen} items={gallery} index={viewerIndex} onIndexChange={setViewerIndex} checker={true} />}
      </Section>

      <Section title='annotate'>
        <Row gap={2} wrap>
          <button type='button' class='vesper-demo-button' onClick={() => setAnnoOpen(true)}>Open</button>
        </Row>
        {annoOpen && <ImageViewer open onOpenChange={setAnnoOpen} items={gallery} index={0} checker={true} annotate={true} />}
      </Section>

      <Section title='draw layer'>
        <Row gap={2} wrap>
          <button type='button' class='vesper-demo-button' onClick={() => setDrawOpen(true)}>Open</button>
        </Row>
        {drawOpen && (
          <ImageViewer
            open
            onOpenChange={setDrawOpen}
            items={gallery}
            index={0}
            checker={true}
            drawLayer={(ctx: any) => <DrawLayer ctx={ctx} />}
          />
        )}
      </Section>

      <Section title='AI task'>
        <Row gap={3} align='start' wrap>
          <button type='button' class='vesper-demo-thumb-button' onClick={() => setAiOpen(true)}>
            <SimpleImage src={aiImage} alt='AI preview' radius='md' expandable={false} className='vesper-demo-ai-thumb' />
          </button>
          <Stack gap={2}>
            {aiActions}
            <ImageFilmstrip items={aiItems} index={0} onSelect={() => {}} />
          </Stack>
        </Row>
        {aiOpen && <ImageViewer open onOpenChange={setAiOpen} items={aiItems} index={0} checker={true} actions={aiActions} side={aiSide} status={aiStatus} statusText={aiStatusText} streamText={aiPrompt} progress={aiProgress} compareMode='off' />}
      </Section>

      <Section title='compare'>
        <div style={{ height: 260, border: '1px solid var(--vesper-border)', borderRadius: 'var(--vesper-radius-md)', overflow: 'hidden' }}>
          <ImageCompareSlider left={svg('before', '#111827')} right={svg('after', '#14532d', '#bbf7d0')} leftTitle='before' rightTitle='after' />
        </div>
      </Section>

      <Section title='meta'>
        <ImageMetaPanel item={gallery[3]} />
      </Section>
    </Stack>
  );
}
