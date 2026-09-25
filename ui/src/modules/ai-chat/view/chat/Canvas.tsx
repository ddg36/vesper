// The Canvas: a code block of the chat beside it. HTML and SVG preview in a
// sandboxed frame (no origin, no network: scripts/chat/canvas.ts); code that
// runs (▶) runs in the chat's folder through the permission gate.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import { previewDoc, previewKind, runnable, type CanvasItem } from '../../scripts/chat/canvas';

interface RunResult { ok: boolean; stdout: string; stderr: string; error: string | null; duration_ms: number }

const SANDBOX = 'allow-scripts';

/** A window of its own: a blank page holding the same sandboxed frame. */
function openWindow(doc: string) {
  const win = window.open('', '_blank');
  if (!win) return;
  win.opener = null;
  win.document.title = 'vesper preview';
  win.document.body.style.margin = '0';
  const frame = win.document.createElement('iframe');
  frame.setAttribute('sandbox', SANDBOX);
  frame.srcdoc = doc;
  frame.style.cssText = 'border:0;width:100vw;height:100vh;display:block;background:#fff';
  win.document.body.append(frame);
}

export function Canvas({ item, chatId, onClose }: { item: CanvasItem; chatId: string; onClose: () => void }) {
  const kind = previewKind(item.lang, item.text);
  const [view, setView] = useState<'preview' | 'code'>(kind ? 'preview' : 'code');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canRun = runnable(item.lang);

  const run = () => {
    setRunning(true);
    setError(null);
    api<RunResult>(`/ai-chat/chats/${chatId}/run`, { lang: item.lang, code: item.text })
      .then(setResult, e => setError(e.code))
      .finally(() => setRunning(false));
  };
  useEffect(() => { if (item.run && canRun) run(); }, [item]);

  const output = result && [result.stdout, result.stderr].filter(Boolean).join('\n');
  return (
    <Stack gap={0} className="vesper-canvas">
      <Row gap={1} className="vesper-canvas-bar">
        <Badge variant="outline">{item.lang || t('canvas.text')}</Badge>
        {kind && (
          <ToggleGroup value={view} onValueChange={(v: 'preview' | 'code') => v && setView(v)}>
            <ToggleGroupItem value="preview" icon="eye" title={t('canvas.preview')} />
            <ToggleGroupItem value="code" icon="code" title={t('canvas.code')} />
          </ToggleGroup>
        )}
        <Spacer />
        {canRun && <Button iconOnly size="sm" variant="ghost" icon="play" title={t('canvas.run')} disabled={running} onClick={run} />}
        {kind && <Button iconOnly size="sm" variant="ghost" icon="maximize" title={t('canvas.open_window')} onClick={() => openWindow(previewDoc(item.lang, item.text))} />}
        <Button iconOnly size="sm" variant="ghost" icon="close" title={t('canvas.close')} onClick={onClose} />
      </Row>
      <Stack grow gap={2} className="vesper-canvas-body">
        {kind && view === 'preview'
          ? <iframe class="vesper-canvas-frame" sandbox={SANDBOX} srcdoc={previewDoc(item.lang, item.text)} title={t('canvas.preview')} />
          : <CodeView lang={item.lang} text={item.text} />}
        {running && <Row gap={1} className="vesper-canvas-running"><Spinner size={14} /> {t('canvas.running')}</Row>}
        {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
        {result && (
          <Stack gap={1}>
            <Row gap={1}>
              <Badge variant={result.ok ? 'green' : 'red'}>{result.ok ? t('canvas.ok') : result.error ?? t('canvas.failed')}</Badge>
              <span class="vesper-canvas-time">{t('canvas.took', { ms: result.duration_ms })}</span>
            </Row>
            {output ? <CodeView lang={t('canvas.output')} text={output} /> : <span class="vesper-canvas-time">{t('canvas.no_output')}</span>}
          </Stack>
        )}
      </Stack>
    </Stack>
  );
}
