// Browser extension-only views. Vesper Basics owns controls and layout;
// the pre-existing extension controllers retain capture/download behavior.
// Build into the extension before distribution, never import TSX at runtime.
import { render } from 'preact';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Label } from '/ui/components/basics/label/Label.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import '/ui/components/tokens.css';
import './browser-tools.css';

const icon = (name: string, label: string, id: string, extra: Record<string, unknown> = {}) =>
  <Button id={id} icon={name} iconOnly size="sm" variant="ghost" title={label} aria-label={label} {...extra} />;

function CaptureView() {
  return <Stack gap={3} className="vesper-browser-tools vesper-browser-capture">
    <Row as="header" gap={2} className="vesper-browser-title">
      <Icon name="camera" size={19} />
      <strong>Capturas</strong>
      <div class="vesper-browser-spacer" />
      <TypographyMuted id="count">Sin captura</TypographyMuted>
    </Row>
    <Row as="nav" gap={1} aria-label="Tipo de captura" className="vesper-browser-toolbar">
      <Button id="mode-page" variant="secondary" icon="globe" size="sm" aria-pressed="true">Web</Button>
      <Button id="mode-youtube" variant="ghost" icon="play" size="sm" aria-pressed="false">YouTube</Button>
    </Row>
    <Stack gap={1}>
      <Row align="center" gap={2}>
        <Label htmlFor="tab-select">Pestaña</Label>
        <div class="vesper-browser-spacer" />
        {icon('refresh', 'Actualizar pestañas', 'refresh-tabs')}
      </Row>
      <NativeSelect id="tab-select" aria-label="Pestaña de origen" />
      <TypographyMuted id="tab-hint" className="vesper-browser-truncate" />
    </Stack>
    <Stack gap={1} id="youtube-options" hidden>
      <Label htmlFor="yt-type">Extracción</Label>
      <NativeSelect id="yt-type" aria-label="Tipo de extracción de YouTube">
        <option value="withoutTimestamps">Transcripción</option>
        <option value="withTimestamps">Con tiempos</option>
        <option value="markdown">Markdown</option>
        <option value="pageNoTranscript">Datos del vídeo</option>
        <option value="commentsOnly">Comentarios</option>
        <option value="fullPage">Completa</option>
      </NativeSelect>
    </Stack>
    <Button id="capture" icon="camera" variant="primary"><span class="capture-label">Capturar contenido</span></Button>
    <Card size="sm"><CardContent>
      <Textarea id="output" variant="default" className="vesper-browser-output" readOnly placeholder="El contenido aparecerá aquí" aria-label="Contenido capturado" />
    </CardContent></Card>
    <Row gap={2} justify="end">
      {icon('copy', 'Copiar contenido', 'copy', { disabled: true })}
      {icon('download', 'Guardar archivo', 'save', { disabled: true })}
    </Row>
    <div id="status" class="vesper-browser-status" role="status" aria-live="polite" />
  </Stack>;
}

function DownloadsView() {
  const speeds = [0, 512, 1024, 2048, 5120, 10240, 20480];
  return <Stack gap={3} className="vesper-browser-tools vesper-browser-downloads">
    <Row as="header" gap={2} className="vesper-browser-title">
      <Icon name="download" size={19} />
      <strong>Descargas</strong>
      <div class="vesper-browser-spacer" />
      {icon('refresh', 'Actualizar', 'refresh')}
      {icon('copy', 'Copiar resumen', 'copy-summary')}
      {icon('file', 'Exportar CSV', 'export-csv')}
    </Row>
    <Card size="sm"><CardContent>
      <Stack gap={2}>
        <Row gap={2} className="vesper-browser-responsive">
          <Input id="url" type="url" placeholder="https://…/archivo" aria-label="URL de descarga" />
          <NativeSelect id="new-target" aria-label="Equipo de destino">
            <option value="remote">PC SSH</option><option value="local">Laptop</option><option value="ask">Preguntar</option>
          </NativeSelect>
          {icon('download', 'Elegir equipo y carpeta', 'add')}
        </Row>
        <Row gap={3} wrap>
          <label class="vesper-browser-switch"><Switch id="intercept" /><span>Intercepción</span></label>
          <label class="vesper-browser-switch"><Switch id="notify" /><span>Notificaciones</span></label>
        </Row>
        <details class="vesper-browser-batch">
          <summary>Descarga por lote</summary>
          <Stack gap={2}>
            <Textarea id="batch-urls" placeholder="Una URL HTTPS por línea" rows={4} aria-label="URLs de descargas por lote" />
            <Row gap={2} justify="between"><TypographyMuted id="batch-count">Una URL por línea · máximo 100</TypographyMuted>{icon('plus', 'Agregar lote', 'batch-add')}</Row>
          </Stack>
        </details>
      </Stack>
    </CardContent></Card>
    <Row as="nav" gap={1} aria-label="Destino" className="vesper-browser-devices">
      <Button className="destination-tab" data-device="remote" aria-selected="true" icon="folder" variant="ghost">
        <span class="vesper-browser-device">PC SSH <strong id="remote-count">0</strong><small id="remote-connection">Consultando conexión…</small></span>
      </Button>
      <Button className="destination-tab" data-device="local" aria-selected="false" icon="viewports" variant="ghost">
        <span class="vesper-browser-device">Laptop <strong id="local-count">0</strong></span>
      </Button>
    </Row>
    <Card size="sm"><CardContent>
      <Stack gap={2}>
        <Row gap={2} className="vesper-browser-responsive">
          <strong id="board-title">PC · SSH</strong>
          <div class="vesper-browser-spacer" />
          {icon('pause', 'Pausar todas', 'pause-all')}
          {icon('play', 'Reanudar todas', 'resume-all')}
          {icon('refresh', 'Reintentar fallidas', 'retry-failed')}
          {icon('trash', 'Limpiar terminadas', 'clear-finished')}
        </Row>
        <TypographyMuted id="board-summary" />
        <div id="remote-warning" class="vesper-browser-error" role="status" />
        <Row id="remote-settings" gap={2} className="vesper-browser-responsive">
          <Label htmlFor="max-concurrent">Simultáneas</Label>
          <NativeSelect id="max-concurrent" aria-label="Descargas simultáneas">
            {[1, 2, 3, 4, 6].map(x => <option key={x} value={x} selected={x === 2}>{x}</option>)}
          </NativeSelect>
          <Label htmlFor="speed-limit">Velocidad</Label>
          <NativeSelect id="speed-limit" aria-label="Límite de velocidad">
            {speeds.map(x => <option key={x} value={x}>{x ? `${x / 1024} MB/s` : 'Sin límite'}</option>)}
          </NativeSelect>
        </Row>
        <Row gap={2} className="vesper-browser-responsive">
          <Input id="search" type="search" placeholder="Buscar archivos" aria-label="Buscar descargas" />
          <NativeSelect id="sort" aria-label="Orden de las descargas">
            <option value="newest">Recientes</option><option value="oldest">Antiguas</option>
            <option value="name">Nombre</option><option value="size">Tamaño</option><option value="progress">Progreso</option>
          </NativeSelect>
        </Row>
        <Row as="nav" gap={1} wrap aria-label="Filtrar descargas" className="vesper-browser-filters">
          {(['all', 'active', 'queued', 'paused', 'completed', 'failed'] as const).map((id, index) =>
            <Button className={`filter ${index === 0 ? 'active' : ''}`} data-filter={id} key={id} size="sm" variant="ghost">
              {['Todas', 'Activas', 'En cola', 'Pausadas', 'Completadas', 'Errores'][index]}
            </Button>)}
        </Row>
        <div id="jobs" class="vesper-browser-jobs" role="list" />
      </Stack>
    </CardContent></Card>
    <div id="notice" class="vesper-browser-status" role="status" aria-live="polite" />
    <TypographyMuted id="last-update" />
  </Stack>;
}

// Legacy download operations keep their audited behavior. Only their
// presentation is enhanced with Vesper's canonical SVG/icon-button visuals.
const jobIcons: Record<string, string> = {
  pause: 'pause', resume: 'play', cancel: 'close', retry: 'refresh',
  priority: 'arrowUp', delete: 'trash', open: 'folder', copy: 'copy',
  'copy-url': 'link', 'copy-sha256': 'file',
};
Object.assign(globalThis, {
  __vesperBrowserTools: {
    decorateDownloadAction(button: HTMLButtonElement, action: string, label: string) {
      button.className = 'vesper-button vesper-button-icon vesper-icon-button-size vesper-button-sm vesper-button-ghost';
      button.setAttribute('aria-label', label);
      button.title = label;
      button.replaceChildren();
      render(<Icon name={jobIcons[action] || 'moreHorizontal'} size={15} />, button);
    },
  },
});

const root = document.getElementById('app');
if (!root) throw new Error('Browser tools mount is missing');
const isCapture = location.pathname.endsWith('capture-popup.html');
render(isCapture ? <CaptureView /> : <DownloadsView />, root);
// Executed only after Basics has created the controls the existing handlers use.
const controller = document.createElement('script');
const browserRuntime = (globalThis as unknown as { chrome: { runtime: { getURL(path: string): string } } }).chrome.runtime;
controller.src = browserRuntime.getURL(isCapture ? 'capture-popup.js' : 'downloads.js');
controller.onerror = () => { throw new Error('The browser tool controller is missing from the packaged extension'); };
document.body.append(controller);
