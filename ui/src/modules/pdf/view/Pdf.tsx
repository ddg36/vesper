// PDF tab: read a PDF (or a pasted text) with its key phrases marked. The
// file is read in the browser, never uploaded; only the page's text goes to
// vesper, which asks a local model first (else the person's Pi) to wrap the
// key phrases in ** — and refuses any answer that changed the text.
import { useEffect, useRef, useState } from 'preact/hooks';
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../api';
import { errorText, t } from '../../../i18n';
import { markedRanges, pieces, type Range } from '../scripts/marks';
import './pdf.css';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const KINDS = ['general', 'scientific', 'argumentative', 'narrative', 'legal'];
const ENGINES = ['auto', 'local', 'pi'];

interface Options { intensity: number; kind: string; engine: string }

function markText(text: string, o: Options) {
  return api<{ text: string; engine: string; model?: string }>('/pdf/mark', { text, intensity: o.intensity, kind: o.kind, engine: o.engine });
}

function Controls({ options, setOptions, busy, onMark, label }: { options: Options; setOptions: (o: Options) => void; busy: boolean; onMark: () => void; label: string }) {
  return (
    <Row gap={3} wrap className="vesper-pdf-controls">
      <Stack gap={0} className="vesper-pdf-intensity">
        <TypographyMuted>{t('pdf.intensity')}</TypographyMuted>
        <Slider value={[options.intensity * 100]} min={0} max={100} step={5} label={t('pdf.intensity')}
          format={(v: number) => t(`pdf.level.${Math.min(4, Math.floor(v / 20))}`)} onValueChange={([v]: number[]) => setOptions({ ...options, intensity: v / 100 })} />
      </Stack>
      <NativeSelect value={options.kind} aria-label={t('pdf.kind')} onChange={(e: any) => setOptions({ ...options, kind: e.currentTarget.value })}>
        {KINDS.map(k => <option key={k} value={k}>{t(`pdf.kind_${k}`)}</option>)}
      </NativeSelect>
      <NativeSelect value={options.engine} aria-label={t('pdf.engine')} onChange={(e: any) => setOptions({ ...options, engine: e.currentTarget.value })}>
        {ENGINES.map(k => <option key={k} value={k}>{t(`pdf.engine_${k}`)}</option>)}
      </NativeSelect>
      <Button variant="primary" icon="sparkles" disabled={busy} onClick={onMark}>{busy ? t('pdf.marking') : label}</Button>
    </Row>
  );
}

type PageText = { text: string; items: { str: string; from: number; transform: number[]; width: number }[] };

async function pageText(page: any): Promise<PageText> {
  const content = await page.getTextContent();
  let text = '';
  const items: PageText['items'] = [];
  for (const item of content.items as any[]) {
    if (typeof item.str !== 'string') continue;
    items.push({ str: item.str, from: text.length, transform: item.transform, width: item.width });
    text += item.str + (item.hasEOL ? '\n' : '');
  }
  return { text, items };
}

function PdfPage({ doc, number, scale, ranges }: { doc: any; number: number; scale: number; ranges: Range[] | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [layout, setLayout] = useState<{ width: number; height: number; spans: { left: number; top: number; size: number; width: number; parts: { text: string; marked: boolean }[] }[] } | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const page = await doc.getPage(number);
      const viewport = page.getViewport({ scale });
      const el = canvas.current!;
      const ratio = window.devicePixelRatio || 1;
      el.width = viewport.width * ratio;
      el.height = viewport.height * ratio;
      el.style.width = `${viewport.width}px`;
      el.style.height = `${viewport.height}px`;
      await page.render({ canvas: el, canvasContext: el.getContext('2d')!, viewport, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] }).promise;
      const { items } = await pageText(page);
      if (cancelled) return;
      setLayout({
        width: viewport.width, height: viewport.height,
        spans: items.map(item => {
          const tx = pdfjs.Util.transform(viewport.transform, item.transform);
          const size = Math.hypot(tx[2], tx[3]);
          return { left: tx[4], top: tx[5] - size, size, width: item.width * scale, parts: pieces(item.str, item.from, ranges ?? []) };
        }),
      });
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [doc, number, scale, ranges]);
  return (
    <div class="vesper-pdf-page" style={layout ? { width: `${layout.width}px`, height: `${layout.height}px` } : undefined}>
      <canvas ref={canvas} />
      {layout && (
        <div class="vesper-pdf-marks" aria-hidden="true">
          {layout.spans.filter(s => s.parts.some(p => p.marked)).map((s, i) => (
            <span key={i} class="vesper-pdf-span" style={{ left: `${s.left}px`, top: `${s.top}px`, fontSize: `${s.size}px`, width: `${s.width}px` }}>
              {s.parts.map((p, j) => (p.marked ? <mark key={j}>{p.text}</mark> : <span key={j}>{p.text}</span>))}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function PdfReader({ options, setOptions }: { options: Options; setOptions: (o: Options) => void }) {
  const [doc, setDoc] = useState<any>(null);
  const [name, setName] = useState('');
  const [page, setPage] = useState(1);
  const [scale, setScale] = useState(1.3);
  const [marks, setMarks] = useState<Record<number, Range[]>>({});
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const open = async (file: File | undefined) => {
    if (!file) return;
    setError(null); setMarks({}); setPage(1); setName(file.name);
    try { setDoc(await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise); } catch { setError('pdf.cannot_open'); }
  };
  const mark = async () => {
    setBusy(true); setError(null);
    try {
      const { text } = await pageText(await doc.getPage(page));
      if (!text.trim()) throw { code: 'pdf.no_text' };
      const answer = await markText(text, options);
      const ranges = markedRanges(text, answer.text);
      setMarks(m => ({ ...m, [page]: ranges }));
      setNote(t('pdf.marked_by', { engine: t(`pdf.by_${answer.engine}`), count: ranges.length }));
    } catch (e: any) { setError(e.code ?? String(e)); } finally { setBusy(false); }
  };
  return (
    <Stack gap={2} className="vesper-pdf-reader">
      <input ref={input} type="file" accept="application/pdf,.pdf" hidden onChange={(e: any) => open(e.currentTarget.files?.[0])} />
      {!doc ? (
        <Empty>
          <EmptyHeader><EmptyMedia icon="file-text" /><EmptyTitle>{t('pdf.open_title')}</EmptyTitle></EmptyHeader>
          <EmptyDescription>{t('pdf.private')}</EmptyDescription>
          <Button variant="primary" icon="upload" onClick={() => input.current?.click()}>{t('pdf.open')}</Button>
        </Empty>
      ) : (
        <>
          <Row gap={2} wrap>
            <Button iconOnly size="sm" variant="ghost" icon="upload" title={t('pdf.open')} onClick={() => input.current?.click()} />
            <span class="vesper-pdf-name" title={name}>{name}</span>
            <Button iconOnly size="sm" variant="ghost" icon="chevron-up" disabled={page <= 1} title={t('pdf.previous')} onClick={() => setPage(p => p - 1)} />
            <TypographyMuted>{t('pdf.page', { page, pages: doc.numPages })}</TypographyMuted>
            <Button iconOnly size="sm" variant="ghost" icon="chevron-down" disabled={page >= doc.numPages} title={t('pdf.next')} onClick={() => setPage(p => p + 1)} />
            <Button iconOnly size="sm" variant="ghost" icon="zoom-out" title={t('pdf.zoom_out')} onClick={() => setScale(s => Math.max(0.5, s - 0.2))} />
            <Button iconOnly size="sm" variant="ghost" icon="zoom-in" title={t('pdf.zoom_in')} onClick={() => setScale(s => Math.min(3, s + 0.2))} />
            <Spacer />
            {marks[page] && <Badge variant="secondary">{note}</Badge>}
          </Row>
          <Controls options={options} setOptions={setOptions} busy={busy} onMark={mark} label={t('pdf.mark_page')} />
          {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
          <div class="vesper-pdf-scroll"><PdfPage key={`${page}:${scale}`} doc={doc} number={page} scale={scale} ranges={marks[page]} /></div>
        </>
      )}
    </Stack>
  );
}

function TextReader({ options, setOptions }: { options: Options; setOptions: (o: Options) => void }) {
  const [text, setText] = useState('');
  const [marked, setMarked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mark = () => {
    setBusy(true); setError(null);
    markText(text, options).then(a => setMarked(a.text), e => setError(e.code ?? String(e))).finally(() => setBusy(false));
  };
  return (
    <Stack gap={2} className="vesper-pdf-reader">
      <Textarea rows={8} value={text} placeholder={t('pdf.paste')} aria-label={t('pdf.paste')} onInput={(e: any) => { setText(e.currentTarget.value); setMarked(null); }} />
      <Controls options={options} setOptions={setOptions} busy={busy || !text.trim()} onMark={mark} label={t('pdf.mark_text')} />
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
      {busy && <Row gap={1}><Spinner size={14} /> {t('pdf.marking')}</Row>}
      {marked && <div class="vesper-pdf-text"><Markdown text={marked} /></div>}
    </Stack>
  );
}

export function Pdf() {
  const [options, setOptions] = useState<Options>({ intensity: 0.5, kind: 'general', engine: 'auto' });
  return (
    <Tabs defaultValue="pdf" className="vesper-pdf">
      <TabsList>
        <TabsTrigger value="pdf">PDF</TabsTrigger>
        <TabsTrigger value="text">{t('pdf.text')}</TabsTrigger>
      </TabsList>
      <TabsContent value="pdf" forceMount className="vesper-pdf-pane"><PdfReader options={options} setOptions={setOptions} /></TabsContent>
      <TabsContent value="text" className="vesper-pdf-pane"><TextReader options={options} setOptions={setOptions} /></TabsContent>
    </Tabs>
  );
}
