// A chat image drawn on, in a dialog: the shared image editor (the same one the
// UI Studio gallery shows), with its tools open: pencils, shapes, arrows, text,
// more pictures pasted or dropped in; the crop tool (or a frame) keeps a part.
// Saved as a PNG with its board (opened again as layers) and its marks in words
// for the model; "UI Studio" carries the board there for a longer edit, and its
// "Send to chat" brings the picture back.
import { useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { boardColors, toPng } from '/ui/components/demo_uistudio/toolkits/export.ts';
import { ImageEditor as Editor } from '/ui/components/demo_uistudio/toolkits/toolkits.tsx';
import { t } from '../../../../i18n';
import { navigate } from '../../../../navigate';
import { describe, type Page, pictureOf, toSvg } from '/ui/components/demo_uistudio/toolkits/model.ts';

export interface Drawn {
  image: { type: 'image'; data: string; mimeType: string };
  /** The board, to open again as layers. */
  pages: Page[];
  /** What was drawn, in words and the picture's pixels (describe). */
  notes: string[];
  size: { w: number; h: number };
}

/** `pages`: the board it was drawn on before (else a new one with `src`). */
export function ImageEditor({ src, pages: before, onSave, onClose }: { src: string; pages?: Page[]; onSave: (drawn: Drawn) => void | Promise<void>; onClose: () => void }) {
  const pages = useRef<Page[]>(before ?? []);
  const [ready, setReady] = useState(!!before?.length);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const board = useRef<HTMLDivElement>(null);

  const save = async () => {
    if (saving) return;
    setSaving(true); setError('');
    try {
      const { paper, ink } = boardColors(board.current!);
      const picture = pictureOf(pages.current[0].els);
      const blob = await toPng(toSvg(picture.els, paper, ink, picture.area));
      const data = await new Promise<string>((done, fail) => {
        const r = new FileReader();
        r.onerror = () => fail(r.error || Error('image.read'));
        r.onload = () => done(String(r.result).split(',')[1]);
        r.readAsDataURL(blob);
      });
      const area = picture.area ?? { x: 0, y: 0, w: 0, h: 0 };
      await onSave({ image: { type: 'image', data, mimeType: 'image/png' }, pages: structuredClone(pages.current),
        notes: describe(picture.els, area), size: { w: Math.round(area.w), h: Math.round(area.h) } });
    } catch (err: any) {
      setError(String(err?.message ?? err));
    } finally { setSaving(false); }
  };
  const toStudio = () => {
    navigate({ view: 'ui-studio', data: { pages: pages.current } });
    onClose();
  };

  return (
    <DialogContent open onOpenChange={onClose} className="vesper-image-editor">
      <DialogHeader><DialogTitle>{t('chat.image_draw_title')}</DialogTitle></DialogHeader>
      <Stack grow gap={0} elRef={board} className="vesper-image-editor-board">
        <Editor src={src} pages={before} tools onPages={next => { pages.current = next; setReady(true); }} />
      </Stack>
      <DialogFooter>
        <TypographyMuted>{error || t('chat.image_draw_hint')}</TypographyMuted>
        <Spacer />
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="outline" icon="palette" onClick={toStudio}>{t('chat.image_draw_studio')}</Button>
        <Button icon="check" disabled={!ready || saving} onClick={() => { void save(); }}>{t('chat.image_draw_save')}</Button>
      </DialogFooter>
    </DialogContent>
  );
}
