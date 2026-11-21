// Change… with the brush: the part to change painted over the picture (its own size, white on
// black when it goes), then only that part changes (crate images.rs inpaint): by the image editor
// (Qwen: its lines kept, a color or the clothes changed as asked) or drawn again from the prompt
// rewritten for the change; nothing outside it moves.
import { useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { fileUrl } from '../../scripts/characters/useLibrary.ts';

/** The painted part as ComfyUI's mask: white where it changes, black elsewhere, the picture's size. */
function maskOf(painted: HTMLCanvasElement): string {
  const out = document.createElement('canvas');
  out.width = painted.width;
  out.height = painted.height;
  const g = out.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, out.width, out.height);
  g.drawImage(painted, 0, 0);
  return out.toDataURL('image/png');
}

export function BrushDialog({ file, canEdit, onPaint, onClose }: {
  file: string; canEdit: boolean; onPaint: (mask: string, change: string, how: { editor: boolean; denoise: number }) => void; onClose: () => void;
}) {
  // The editor keeps the part's lines (a new color, other clothes); drawing again remakes it.
  const [editor, setEditor] = useState(canEdit);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState(40);
  const [change, setChange] = useState('');
  const [painted, setPainted] = useState(false);
  // How much the painted part may change: low keeps its lines (a new color), high draws it anew.
  const [strength, setStrength] = useState(0.75);
  const drawing = useRef(false);
  const fit = (img: HTMLImageElement) => { const c = canvas.current!; c.width = img.naturalWidth; c.height = img.naturalHeight; };
  // A pointer's place on the picture (its own pixels), and the brush in them.
  const at = (e: PointerEvent) => {
    const c = canvas.current!, r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * c.width) / r.width, y: ((e.clientY - r.top) * c.height) / r.height, scale: c.width / r.width };
  };
  const stroke = (e: PointerEvent, begin: boolean) => {
    const g = canvas.current!.getContext('2d')!;
    const p = at(e);
    g.strokeStyle = g.fillStyle = '#fff';
    g.lineCap = g.lineJoin = 'round';
    g.lineWidth = size * p.scale;
    // A soft edge: the changed part blends into the rest (no seam where the mask ends).
    g.shadowColor = '#fff';
    g.shadowBlur = size * p.scale * 0.35;
    if (begin) { g.beginPath(); g.moveTo(p.x, p.y); g.arc(p.x, p.y, (size * p.scale) / 2, 0, Math.PI * 2); g.fill(); g.beginPath(); g.moveTo(p.x, p.y); }
    else { g.lineTo(p.x, p.y); g.stroke(); }
    setPainted(true);
  };
  const clear = () => { const c = canvas.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setPainted(false); };
  const go = () => { if (painted && change.trim()) onPaint(maskOf(canvas.current!), change.trim(), { editor, denoise: strength }); };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent className="vesper-brush">
        <DialogHeader>
          <DialogTitle>{t('pics.brush_title')}</DialogTitle>
          <DialogDescription>{t('pics.brush_help')}</DialogDescription>
        </DialogHeader>
        <Stack gap={2}>
          <div class="vesper-brush-stage">
            <img src={fileUrl(file)} alt="" onLoad={(e: Event) => fit(e.currentTarget as HTMLImageElement)} />
            <canvas ref={canvas} class="vesper-brush-mask" aria-label={t('pics.brush_title')}
              onPointerDown={(e: PointerEvent) => { drawing.current = true; (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId); stroke(e, true); }}
              onPointerMove={(e: PointerEvent) => { if (drawing.current) stroke(e, false); }}
              onPointerUp={() => { drawing.current = false; }} onPointerCancel={() => { drawing.current = false; }} />
          </div>
          <Row gap={2} align="center">
            <TypographyMuted>{t('pics.brush_size')}</TypographyMuted>
            <Slider min={8} max={160} step={2} value={[size]} onValueChange={([v]: number[]) => setSize(v)} />
            <Button size="sm" variant="ghost" icon="trash" disabled={!painted} onClick={clear}>{t('pics.brush_clear')}</Button>
          </Row>
          <ToggleGroup type="single">
            <ToggleGroupItem pressed={editor} disabled={!canEdit} title={t('pics.brush_editor_help')} onClick={() => setEditor(true)}>{t('pics.brush_editor')}</ToggleGroupItem>
            <ToggleGroupItem pressed={!editor} title={t('pics.brush_draw_help')} onClick={() => setEditor(false)}>{t('pics.brush_draw')}</ToggleGroupItem>
          </ToggleGroup>
          {!editor && (
            <Row gap={2} align="center" title={t('pics.brush_strength_help')}>
              <TypographyMuted>{t('pics.brush_strength', { n: Math.round(strength * 100) })}</TypographyMuted>
              <Slider min={0.3} max={1} step={0.05} value={[strength]} onValueChange={([v]: number[]) => setStrength(v)} />
            </Row>
          )}
          <Input value={change} placeholder={t('pics.brush_placeholder')} aria-label={t('pics.change')}
            onInput={(e: Event) => setChange((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') go(); }} />
        </Stack>
        <DialogFooter>
          {!painted && <TypographyMuted>{t('pics.brush_paint_first')}</TypographyMuted>}
          <Spacer />
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" icon="brush" disabled={!painted || !change.trim()} onClick={go}>{t('pics.change_go')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
