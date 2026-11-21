// A character's album: every picture drawn of it (crate images.rs keeps a page
// per picture: the chat, the mode, how it felt, the prompt, when), day by day,
// newest first; the pictures it came with (imported, older) as "earlier". A
// picture opens (big on a click); it goes back into the chat, is drawn again (the same
// prompt, a new seed: it joins the album), becomes the sprite of its feeling or
// the scene, is downloaded or taken out of the gallery; one from this chat
// scrolls to its message.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { ImageViewer, SimpleImage } from '/ui/components/basics/image/Image.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted, TypographySmall } from '/ui/components/basics/typography/Typography.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { DrawingBlock, drawingMaskDataUrl, drawingPagesFromImage } from '../../../../shared/DrawingBlock.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import type { Cast } from '../../scripts/characters/useCast.ts';
import { albumDays, type AlbumItem } from '../../scripts/characters/imagine.ts';
import { draw } from '../../scripts/characters/images.ts';
import { emoteOf } from '../../scripts/characters/sprites.ts';
import { fileUrl } from '../../scripts/characters/useLibrary.ts';
import { film } from '../../scripts/characters/film.ts';
import type { AlbumPage } from '../../scripts/characters/card.ts';

type Act = (command: Record<string, unknown>) => Promise<unknown>;

const when = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const dayName = (at: number) => new Date(at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });

/** A day of the album as a film: played here while it is recorded, then kept as a WebM. */
function FilmPlayer({ pictures, title, name, onClose }: { pictures: AlbumItem[]; title: string; name: string; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [time, setTime] = useState({ t: 0, total: 1 });
  const [made, setMade] = useState<string | null>(null);
  const [failed, setFailed] = useState('');
  useEffect(() => {
    let url = '';
    film(canvas.current!, [...pictures].reverse().map(i => ({ url: fileUrl(i.file), mood: i.page?.mood })), title, (t, total) => setTime({ t, total }))
      .then(blob => { url = URL.createObjectURL(blob); setMade(url); }, (e: any) => setFailed(errorText(e?.message ?? String(e))));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, []);
  return (
    <Stack gap={2}>
      <canvas ref={canvas} width={1280} height={720} class="vesper-film" />
      <Row gap={2} align="center">
        {!made && !failed && <TypographyMuted>{t('album.filming', { s: Math.floor(time.t), total: Math.round(time.total) })}</TypographyMuted>}
        {failed && <TypographyMuted>{failed}</TypographyMuted>}
        <Spacer />
        {made && <Button size="sm" variant="primary" icon="download" onClick={() => { const a = document.createElement('a'); a.href = made; a.download = `${name} - ${title}.webm`; a.click(); }}>{t('album.film_keep')}</Button>}
        <Button size="sm" variant="ghost" icon="chevronLeft" onClick={onClose}>{t('album.back')}</Button>
      </Row>
    </Stack>
  );
}

export function AlbumDialog({ cast, chatId, act, onClose }: { cast: Cast; chatId: string; act: Act; onClose: () => void }) {
  const people = cast.character ? [cast.character] : cast.members;
  const [who, setWho] = useState(cast.current.id ?? people[0]?.id ?? '');
  const c = people.find(p => p.id === who) ?? people[0];
  const [open, setOpen] = useState<AlbumItem | null>(null);
  const [working, setWorking] = useState('');
  const [said, setSaid] = useState('');
  const [filming, setFilming] = useState<{ title: string; items: AlbumItem[] } | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorSrc, setEditorSrc] = useState<string | null>(null);
  const [editorData, setEditorData] = useState<Record<string, any>>({ mode: 'sketch' });
  const [maskPrompt, setMaskPrompt] = useState('');
  const [maskBusy, setMaskBusy] = useState(false);
  const [albumCompare, setAlbumCompare] = useState<{ src: string; title: string } | null>(null);
  if (!c) return null;
  const album = (c.data.album ?? {}) as Record<string, AlbumPage>;
  const days = albumDays(c.data.gallery ?? [], album, dayName);
  const page = open ? album[open.file] ?? null : null;
  const patch = (data: Record<string, unknown>) => api(`/ai-chat/characters/${c.id}`, { data }, 'PATCH');
  const run = (label: string, job: () => Promise<unknown>) => {
    setWorking(label);
    setSaid('');
    job().then(() => setSaid(t(`album.done_${label}`)), (e: any) => setSaid(errorText(e?.code ?? e?.message ?? String(e)))).finally(() => setWorking(''));
  };
  const ensureAlbumEditor = (src: string, force = false) => {
    if (!src || (!force && editorSrc === src)) return;
    setEditorSrc(src);
    setEditorData({ mode: 'sketch' });
    const img = new window.Image();
    const setInitial = (w: number, h: number) => setEditorData({ mode: 'sketch', pages: drawingPagesFromImage(src, w, h) });
    img.onload = () => setInitial(img.naturalWidth || 1024, img.naturalHeight || 1024);
    img.onerror = () => setInitial(1024, 1024);
    img.src = src;
  };
  const applyAlbumMask = async () => {
    if (!open || maskBusy) return;
    const asked = maskPrompt.trim() || page?.prompt || t('album.edit_prompt_default');
    setMaskBusy(true);
    try {
      const mask = await drawingMaskDataUrl(editorData);
      if (!mask) { setSaid(t('chars.sprite_mask_no_draw')); return; }
      const made: any = await api('/ai-chat/images/inpaint', { file: open.file, mask, prompt: asked, negative: page?.negative ?? '', character: c.id, chat: page?.chat ?? chatId, denoise: 0.75 });
      const newFile = String(made?.file ?? '');
      if (!newFile) throw new Error('images.empty');
      const previousSrc = fileUrl(open.file);
      await patch({ gallery: [newFile, ...(c.data.gallery ?? [])] });
      setOpen({ file: newFile } as any);
      setAlbumCompare({ src: previousSrc, title: t('album.compare_original') });
      setEditorSrc(null);
      setEditorData({ mode: 'sketch' });
      setMaskPrompt('');
      setEditorOpen(false);
      setSaid(t('album.done_edit'));
    } catch (e: any) {
      setSaid(errorText(e?.code ?? e?.message ?? String(e)));
    } finally {
      setMaskBusy(false);
    }
  };

  const again = () => run('again', () => draw({
    prompt: page!.prompt, negative: page!.negative ?? '', width: page!.width ?? 1024, height: page!.height ?? 1024,
    character: c.id, persona: cast.persona?.id ?? null, chat: page!.chat ?? chatId, mode: page!.mode ?? 'free', mood: page!.mood ?? undefined,
  }));
  const toChat = () => run('to_chat', () => act({
    type: 'message-insert', kind: 'image', text: `[${c.name} sends a picture: ${page?.prompt ?? ''}]`,
    details: { file: open!.file, files: [open!.file], at: 0, prompt: page?.prompt ?? '', mode: page?.mode ?? 'free', by: { id: c.id, name: c.name } },
  }));
  const inThisChat = page?.chat === chatId;
  const goTo = () => {
    const img = [...document.querySelectorAll<HTMLImageElement>('.vesper-picture img')].find(i => i.src.endsWith(`/${open!.file}`));
    if (!img) { setSaid(t('album.not_shown')); return; }
    onClose();
    img.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent className="vesper-album">
        <DialogHeader>
          <DialogTitle>{t('album.title', { name: c.name })}</DialogTitle>
          <DialogDescription>{t('album.help', { n: (c.data.gallery ?? []).length })}</DialogDescription>
        </DialogHeader>
        {people.length > 1 && (
          <ToggleGroup type="single">
            {people.map(p => <ToggleGroupItem key={p.id} pressed={p.id === c.id} onClick={() => { setWho(p.id); setOpen(null); }}>{p.name}</ToggleGroupItem>)}
          </ToggleGroup>
        )}
        {open ? (
          <Stack gap={2}>
            <Row gap={1} align="center">
              <Button size="sm" variant="ghost" icon="chevronLeft" onClick={() => { setAlbumCompare(null); setOpen(null); setSaid(''); }}>{t('album.back')}</Button>
              <Spacer />
              {page?.mood && <Badge variant="outline">{emoteOf(page.mood)} {page.mood}</Badge>}
              {page?.mode && <Badge variant="outline">{t(`pics.mode_${page.mode}`)}</Badge>}
              {page && <TypographyMuted>{dayName(page.at)} · {when(page.at)}</TypographyMuted>}
            </Row>
            <SimpleImage src={fileUrl(open.file)} alt={page?.prompt ?? ''} fit="contain" className="vesper-album-big" />
            <Row gap={1} wrap>
              <Button size="sm" variant="ghost" icon="send" disabled={Boolean(working)} onClick={toChat}>{t('album.to_chat')}</Button>
              <Button size="sm" variant="ghost" icon="pencil" disabled={Boolean(working) || maskBusy} onClick={() => { ensureAlbumEditor(fileUrl(open.file), true); setViewerOpen(true); setEditorOpen(true); }}>{t('pics.brush')}</Button>
              {page && <Button size="sm" variant="ghost" icon="brush" disabled={Boolean(working)} onClick={again}>{working === 'again' ? t('pics.drawing') : t('album.again')}</Button>}
              {page?.mood && <Button size="sm" variant="ghost" icon="user" disabled={Boolean(working)} onClick={() => run('sprite', () => patch({ expressions: { [page.mood!]: open.file } }))}>{t('album.as_sprite', { mood: page.mood })}</Button>}
              <Button size="sm" variant="ghost" icon="image" disabled={Boolean(working)} onClick={() => run('scene', () => patch({ background: open.file }))}>{t('pics.as_scene')}</Button>
              {inThisChat && <Button size="sm" variant="ghost" icon="arrowRight" onClick={goTo}>{t('album.go_to')}</Button>}
              <Button size="sm" variant="ghost" icon="download" onClick={() => { const a = document.createElement('a'); a.href = fileUrl(open.file); a.download = `${c.name}-${page?.seed ?? open.file}.png`; a.click(); }}>{t('pics.download')}</Button>
              <Button size="sm" variant="ghost" icon="trash" danger disabled={Boolean(working)}
                onClick={() => { const file = open.file; run('removed', () => patch({ gallery: (c.data.gallery ?? []).filter(f => f !== file) }).then(() => setOpen(null))); }}>{t('album.remove')}</Button>
            </Row>
            {said && <TypographyMuted>{said}</TypographyMuted>}
            {page && !inThisChat && page.chat && <TypographyMuted>{t('album.other_chat')}</TypographyMuted>}
            {page?.prompt && <details class="vesper-picture-prompt"><summary>{t('pics.prompt')}</summary><span>{page.prompt}</span></details>}
            {viewerOpen && open && (
              <ImageViewer
                open
                onOpenChange={(o: boolean) => { setViewerOpen(o); if (!o) setEditorOpen(false); }}
                items={[{ src: fileUrl(open.file), title: page?.mood ? `${emoteOf(page.mood)} ${page.mood}` : c.name, subtitle: page?.prompt ?? '', meta: { prompt: page?.prompt ?? '', negative: page?.negative ?? '', seed: page?.seed, mode: page?.mode, chat: page?.chat, at: page?.at }, compare: albumCompare ?? undefined }]}
                index={0}
                checker={false}
                status={maskBusy ? 'processing' : undefined}
                onTools={() => { ensureAlbumEditor(fileUrl(open.file), true); setEditorOpen(o => !o); }}
                toolsActive={editorOpen}
                toolsTitle={t('pics.brush_help')}
                statusText={maskBusy ? t('pics.drawing') : undefined}
                side={editorOpen ? (
                  <Stack gap={2} style={{ minWidth: 360, maxWidth: 520 }}>
                    <Textarea rows={2} value={maskPrompt} placeholder={t('pics.change_placeholder')} aria-label={t('pics.change')} onInput={(e: Event) => setMaskPrompt((e.currentTarget as HTMLTextAreaElement).value)} />
                    <Row gap={1} wrap>
                      <Button size="sm" variant="primary" icon="brush" disabled={maskBusy || Boolean(working)} onClick={() => { applyAlbumMask().catch(() => {}); }}>{t('pics.change_go')}</Button>
                      <Button size="sm" variant="ghost" icon="close" onClick={() => setEditorOpen(false)}>{t('common.cancel')}</Button>
                    </Row>
                    <DrawingBlock data={editorData} onChange={(next: any) => setEditorData(next)} />
                  </Stack>
                ) : undefined}
                actions={(
                  <Row gap={1} wrap>
                    <Button size="sm" variant="ghost" icon="download" onClick={() => { const a = document.createElement('a'); a.href = fileUrl(open.file); a.download = `${c.name}-${page?.seed ?? open.file}.png`; a.click(); }}>{t('pics.download')}</Button>
                  </Row>
                )}
              />
            )}
          </Stack>
        ) : filming ? (
          <FilmPlayer pictures={filming.items} title={filming.title} name={c.name} onClose={() => setFilming(null)} />
        ) : days.length ? (
          <Stack gap={3} overflow="scroll-y" className="vesper-album-days">
            {days.map(d => (
              <Stack key={d.day ?? 'earlier'} gap={1}>
                <Row gap={2} align="center">
                  <TypographySmall>{d.day ?? t('album.earlier')}</TypographySmall>
                  {d.items.length > 1 && <Button size="sm" variant="ghost" icon="play" title={t('album.film_help')} onClick={() => setFilming({ title: `${c.name} · ${d.day ?? t('album.earlier')}`, items: d.items })}>{t('album.film')}</Button>}
                </Row>
                {/* Masonry (columns): each picture in its own shape, no bars; one with no page was uploaded, not drawn. */}
                <div class="vesper-album-masonry">
                  {d.items.map(i => (
                    <button key={i.file} type="button" class="vesper-album-card" title={i.page?.prompt ?? ''} onClick={() => { setAlbumCompare(null); setOpen(i); }}>
                      <img src={fileUrl(i.file)} alt={i.page?.prompt ?? ''} loading="lazy" />
                      <span class="vesper-album-tag">{i.page ? `${i.page.mood ? `${emoteOf(i.page.mood) || '·'} ` : ''}${when(i.page.at)}${i.page.chat === chatId ? ' ★' : ''}` : `📤 ${t('album.uploaded')}`}</span>
                    </button>
                  ))}
                </div>
              </Stack>
            ))}
          </Stack>
        ) : (
          <TypographyMuted>{t('album.empty')}</TypographyMuted>
        )}
      </DialogContent>
    </Dialog>
  );
}
