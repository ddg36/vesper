// Pictures in a chat, as SillyTavern's Image Generation and Captioning (crate
// characters/images.rs draws and describes; pi-extension/messages.ts keeps
// them in the session): the 🎨 menu (the character's portrait, its face, the
// persona, the whole story, the last message — read or as it is —, the
// background, free from what is typed; the style), the prompt edited before it
// is drawn, a picture in the chat with its swipes (the same prompt drawn again),
// used as the scene, described; a picture described before it is sent; the
// settings (engine, ComfyUI workflow with placeholders, prefixes, styles, the
// pictures the chat makes on its own, the local model that writes and reads);
// each character's album.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { ImageViewer, SimpleImage } from '/ui/components/basics/image/Image.tsx';
import { DrawingBlock, drawingMaskDataUrl, drawingPagesFromImage } from '../../../../shared/DrawingBlock.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { navigate } from '../../../../navigate';
import { errorText, t } from '../../../../i18n';
import type { Chat } from '../../scripts/chat/useChat';
import type { Cast } from '../../scripts/characters/useCast.ts';
import { chatLines, textOf } from '../../scripts/characters/group.ts';
import { bothWays, captionLine, familyOf, forChat, linesOf, MODES, type Mode, type Prompt } from '../../scripts/characters/imagine.ts';
import { baseLabel, isStrong, outfitOf } from '../../scripts/characters/sprites.ts';

import { cancelGeneration, caption, draw, localModels, pickLocalModel, promptFor, removeBackground, type LocalModel } from '../../scripts/characters/images.ts';
import { fileUrl, type Binding, type ChatImages, type ImageSettings, type Settings } from '../../scripts/characters/useLibrary.ts';
import { placeKey } from './VnStage.tsx';
import { AlbumDialog } from './Album.tsx';
import { StudioDialog } from './Studio.tsx';
import { WorkflowsDialog } from './Workflows.tsx';
import { BrushDialog } from './Brush.tsx';

/** Whether a pack has a sprite for a feeling in these clothes. */
const spriteHas = (expressions: Record<string, string> | undefined, mood: string, outfit: string) =>
  Object.keys(expressions ?? {}).some(k => baseLabel(k) === baseLabel(mood) && outfitOf(k) === outfit);

/** One click under "Change…": the changes asked for most (in the person's language, the model rewrites in English). */
const QUICK_CHANGES = ['closer', 'full', 'pose', 'smile', 'night'];
/** The person's own changes, by how often they were asked: the three most used come first as chips. */
const CHANGES_KEY = 'vesper.pics.changes';
function usedChanges(): Record<string, number> {
  try { return JSON.parse(localStorage.getItem(CHANGES_KEY) ?? '{}') ?? {}; } catch { return {}; }
}
function rememberChange(change: string) {
  const all = usedChanges();
  all[change] = (all[change] ?? 0) + 1;
  const kept = Object.entries(all).sort((a, b) => b[1] - a[1]).slice(0, 20);
  try { localStorage.setItem(CHANGES_KEY, JSON.stringify(Object.fromEntries(kept))); } catch { /* private window: not remembered */ }
}
const favoriteChanges = () => Object.entries(usedChanges()).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c]) => c);
const SOURCE_ICON: Record<string, string> = { style: '🎨', prefix: '✍', card: '🃏', writer: '🖋' };
/** The words of four letters or more a line and a prompt both have (English stories: a story in another language shares few). */
export const sharedWords = (line: string, prompt: string) => {
  const words = (text: string) => new Set(text.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
  const inPrompt = words(prompt);
  return [...words(line)].filter(w => inPrompt.has(w));
};
/** What a model profile keeps: the checkpoint and what draws well with it. */
const PROFILE_KEYS = ['comfy_model', 'prefix', 'negative', 'steps', 'cfg', 'sampler', 'scheduler', 'style'] as const;

/** A picture message's versions: its files, each one's prompt (a changed version has its own), the one shown. */
function versions(message: any) {
  const d = message.details ?? {};
  const files: string[] = d.files ?? (d.file ? [d.file] : []);
  const prompts: string[] = files.map((_, i) => d.prompts?.[i] ?? d.prompt ?? '');
  return { d, files, prompts, at: Math.max(0, Math.min(d.at ?? 0, files.length - 1)) };
}

/** What the chat draws on its own, each switched on and off right from the pictures menu. */
const AUTOMATIC: { key: string; label: string; on: (s: ImageSettings) => boolean; flip: (s: ImageSettings) => Partial<ImageSettings> }[] = [
  { key: 'every', label: 'pics.after_every_reply', on: s => s.auto_every === 1, flip: s => (s.auto_every === 1 ? { auto_every: 0 } : { auto_every: 1, auto_mode: 'last' }) },
  { key: 'change', label: 'pics.s_auto_on_change', on: s => Boolean(s.auto_on_change), flip: s => ({ auto_on_change: !s.auto_on_change }) },
  { key: 'selfie', label: 'pics.s_auto_selfie', on: s => s.auto_selfie, flip: s => ({ auto_selfie: !s.auto_selfie }) },
  { key: 'scene', label: 'pics.s_auto_scene', on: s => Boolean(s.auto_scene), flip: s => ({ auto_scene: !s.auto_scene }) },
  { key: 'interactive', label: 'pics.s_interactive', on: s => Boolean(s.interactive), flip: s => ({ interactive: !s.interactive }) },
  // Consent, once: then the story decides, each picture rated by its moment and the chat told it may go explicit.
  { key: 'nsfw', label: 'pics.s_nsfw', on: s => Boolean(s.nsfw), flip: s => ({ nsfw: !s.nsfw }) },
];

type Act = (command: Record<string, unknown>) => Promise<unknown>;
const PLACEHOLDERS = ['prompt', 'negative_prompt', 'model', 'width', 'height', 'seed', 'steps', 'scale', 'sampler', 'scheduler', 'denoise', 'clip_skip', 'vae', 'char_avatar', 'user_avatar'];
const used = (workflow: string) => new Set([...workflow.matchAll(/"%([a-z_0-9]+)%"/g)].map(m => m[1]));

/** Pictures for a chat: imagine (a mode), swipe, describe, paint the scene; and the dialogs they open. */
export function usePictures({ chatId, cast, chat, act, onNotice, setDraft, draft }: {
  chatId: string; cast: Cast; chat: Chat; act: Act; onNotice: (text: string) => void; setDraft: (text: string) => void; draft: string;
}) {
  // The person's picture settings as this chat has them (its ceiling, writer, checkpoint, style).
  const s = forChat(cast.settings?.images, cast.binding?.data.images);
  const [drawing, setDrawing] = useState<string | null>(null);
  const [editing, setEditing] = useState<(Prompt & { character: string | null }) | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [described, setDescribed] = useState<{ text: string } | null>(null);
  const [albumOpen, setAlbumOpen] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [workflowsOpen, setWorkflowsOpen] = useState(false);
  const fail = (e: any) => { setDrawing(null); onNotice(errorText(e?.code ?? e?.message ?? String(e))); };
  // Development: ?qa=studio|album|settings|workflows&chat=<id> opens that dialog in that chat (visual tests go straight there).
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const q = new URLSearchParams(location.search);
    if (q.get('chat') !== chatId) return;
    ({ studio: setStudioOpen, album: setAlbumOpen, settings: setSettingsOpen, workflows: setWorkflowsOpen } as Record<string, (o: boolean) => void>)[q.get('qa') ?? '']?.(true);
  }, [chatId]);
  const solo = cast.character ? { id: cast.character.id, name: cast.character.name } : null;
  const nameOf = (id: string | null) => (id && (cast.members.find(m => m.id === id)?.name ?? (cast.character?.id === id ? cast.character.name : ''))) || 'Vesper';

  /** A picture as one of the character's sprites (its feeling, in what it wears here): a variation when it has one already. */
  const asSprite = async (file: string, id: string, mood: string) => {
    const c = cast.members.find(m => m.id === id) ?? (cast.character?.id === id ? cast.character : null);
    if (!c) return '';
    const have = c.data.expressions ?? {};
    const outfit = cast.outfitOf(c);
    const sfx = outfit ? `@${outfit}` : '';
    let key = `${mood}${sfx}`;
    for (let n = 2; have[key]; n++) key = `${mood}#${n}${sfx}`;
    let stored = file;
    // If the person asked for transparent sprites, the matte is part of keeping it as a sprite.
    if (s?.transparent_sprites && (s.engine === 'comfyui' || s.engine === 'workflow')) {
      try { stored = (await removeBackground(file, c.id, false)).file; } catch { /* keep the picture as it is */ }
    }
    await api(`/ai-chat/characters/${c.id}`, { data: { expressions: { [key]: stored } } }, 'PATCH');
    return key;
  };

  const insert = async (p: Prompt, character: string | null, kind?: string, line = '') => {
    setDrawing(p.mode);
    const mood = cast.current.emotion;
    const d = await draw({ prompt: p.prompt, negative: p.negative, width: p.width, height: p.height, seed: p.seed, character, persona: cast.persona?.id ?? null, chat: chatId, mode: p.mode, mood, kind });
    // A portrait or face drawn in a strong moment fills the sprite it lacked for that feeling.
    const c = character ? cast.members.find(m => m.id === character) ?? (cast.character?.id === character ? cast.character : null) : null;
    if (c && (p.mode === 'face' || p.mode === 'you') && isStrong(mood) && !spriteHas((cast.spriteExpressionsFor?.(c) ?? c.data.expressions), mood, cast.outfitOf(c))) asSprite(d.file, c.id, mood).catch(() => {});
    const by = p.mode === 'me' ? cast.you : nameOf(character);
    await act({
      type: 'message-insert', kind: 'image', text: `[${by} sends a picture: ${p.prompt}]`,
      details: { file: d.file, files: [d.file], at: 0, prompt: p.prompt, negative: p.negative, width: p.width, height: p.height, seed: d.seed, mode: p.mode, by: { id: character, name: by }, hidden: s?.in_prompt === 'hidden', rating: p.rating, sources: p.sources, mood, line: line.slice(0, 400) },
    });
    // Likeness checked by the vision model (when asked): a picture that does not show the character is said.
    const looks = c?.data.image_prompt?.positive;
    if (s?.check_likeness && c && looks && (p.mode === 'you' || p.mode === 'face')) {
      caption({ file: d.file, question: `Does this picture show someone who looks like this: ${looks}? Answer yes or no first.` })
        .then(answer => { if (/^\W*no\b/i.test(answer)) onNotice(t('pics.unlike', { name: c.name })); }, () => {});
    }
    setDrawing(null);
    return d;
  };

  /** A picture of a mode; `kind` "auto" when the chat draws it on its own (its own workflow and checkpoint, if set). */
  const imagine = async (mode: Mode, subject = '', kind?: string) => {
    try {
      setDrawing(mode);
      const lines = chatLines(chat.transcript.messages as any, solo, cast.you, textOf);
      const character = mode === 'me' || !cast.active ? null : cast.current.id ?? cast.character?.id ?? cast.members[0]?.id ?? null;
      const last = lines.filter(l => !l.isUser).at(-1)?.text ?? '';
      const p = await promptFor({
        mode, character, persona: cast.persona?.id ?? null, lines: linesOf(lines), user: cast.you,
        // A subject given (the character's own picture words) wins; else the last line, or the draft.
        subject: subject || (mode === 'raw_last' ? last : draft.trim()), mood: cast.current.emotion, chat: chatId,
      });
      if (mode === 'free' && !subject && draft.trim()) setDraft('');
      if (s?.edit_before) { setDrawing(null); setEditing({ ...p, character }); return; }
      await insert(p, character, kind, last);
    } catch (e) { fail(e); }
  };

  /** Another drawing of the shown version's prompt (a new seed); ◀ ▶ go through the ones made. */
  const swipe = async (message: any, by: number) => {
    const { d, files, prompts, at: shown } = versions(message);
    const at = shown + by;
    try {
      if (at < 0) return;
      if (at < files.length) { await act({ type: 'message-insert', kind: 'image-state', targetId: message.entryId, files, at, prompts }); return; }
      setDrawing(d.mode ?? 'free');
      const made = await draw({ prompt: prompts[shown], negative: d.negative ?? '', width: d.width ?? 1024, height: d.height ?? 1024, character: d.by?.id ?? null, persona: cast.persona?.id ?? null, chat: chatId, mode: d.mode, mood: cast.current.emotion });
      await act({ type: 'message-insert', kind: 'image-state', targetId: message.entryId, files: [...files, made.file], at: files.length, prompts: [...prompts, prompts[shown]] });
      setDrawing(null);
    } catch (e) { fail(e); }
  };

  /** The shown version again with the change the person asks for ("at night, smiling"): the local
   *  model rewrites its prompt, the rest kept, and the new version comes after the others. */
  const revise = async (message: any, change: string) => {
    const { d, files, prompts, at } = versions(message);
    try {
      setDrawing(d.mode ?? 'free');
      const r = await api<{ prompt: string; negative: string }>('/ai-chat/images/revise', { prompt: prompts[at], change, character: d.by?.id ?? null, chat: chatId });
      const made = await draw({ prompt: r.prompt, negative: r.negative, width: d.width ?? 1024, height: d.height ?? 1024, character: d.by?.id ?? null, persona: cast.persona?.id ?? null, chat: chatId, mode: d.mode, mood: cast.current.emotion });
      await act({ type: 'message-insert', kind: 'image-state', targetId: message.entryId, files: [...files, made.file], at: files.length, prompts: [...prompts, r.prompt] });
    } catch (e) { fail(e); } finally { setDrawing(null); }
  };

  /** The painted part of the shown version drawn again for the change ("her hair red"), the rest as it
   *  was: the prompt rewritten first (its rating too), then only the mask redrawn; a new version. */
  const paint = async (message: any, change: string, mask: string, how: { editor: boolean; denoise: number }) => {
    const { d, files, prompts, at } = versions(message);
    try {
      setDrawing(d.mode ?? 'free');
      // The editor's way takes the change in words; drawing again, the prompt rewritten for it.
      const r = how.editor ? { prompt: prompts[at], negative: d.negative ?? '' } : await api<{ prompt: string; negative: string }>('/ai-chat/images/revise', { prompt: prompts[at], change, character: d.by?.id ?? null, chat: chatId });
      const made = await api<{ file: string }>('/ai-chat/images/inpaint', { file: files[at], mask, prompt: r.prompt, negative: r.negative, character: d.by?.id ?? null, chat: chatId, denoise: how.denoise, ...(how.editor && { change }) });
      await act({ type: 'message-insert', kind: 'image-state', targetId: message.entryId, files: [...files, made.file], at: files.length, prompts: [...prompts, how.editor ? `${prompts[at]} [${change}]` : r.prompt] });
    } catch (e) { fail(e); } finally { setDrawing(null); }
  };

  /** The shown version away; the only one takes the picture out of the chat. */
  const remove = async (message: any) => {
    const { files, prompts, at } = versions(message);
    try {
      if (files.length <= 1) { await act({ type: 'message-delete', targetId: message.entryId }); return; }
      const keep = files.filter((_, i) => i !== at);
      await act({ type: 'message-insert', kind: 'image-state', targetId: message.entryId, files: keep, at: Math.min(at, keep.length - 1), prompts: prompts.filter((_, i) => i !== at) });
    } catch (e) { fail(e); }
  };

  /** A picture behind the visual novel: the character's scene, or this place's. */
  const asScene = async (file: string) => {
    if (cast.character) await cast.setProfileBackground?.(cast.character, file);
    else await api<Binding>(`/ai-chat/chats/${chatId}/character`, { data: { scenes: { [placeKey(cast.current.place || cast.group?.name || 'here')]: file } } }, 'PUT');
    onNotice(t('pics.scene_set'));
  };

  /** The place drawn for the visual novel, kept by place (a new chapter, when the person asked for it). */
  const paintScene = async () => {
    const place = cast.current.place || cast.group?.name || 'here';
    const lines = chatLines(chat.transcript.messages as any, solo, cast.you, textOf);
    const p = await promptFor({ mode: 'background', character: cast.character?.id ?? null, lines: linesOf(lines), user: cast.you, chat: chatId });
    const d = await draw({ prompt: p.prompt, negative: p.negative, width: p.width, height: p.height, chat: chatId, mode: 'background' });
    await api<Binding>(`/ai-chat/chats/${chatId}/character`, { data: { scenes: { [placeKey(place)]: d.file } } }, 'PUT');
    return place;
  };

  /** A picture described by the local model, in the caption template, into the box (to be edited before it goes). */
  const describeData = async (data: string, question = '') => {
    try {
      setDrawing('caption');
      const text = await caption({ data, question });
      setDrawing(null);
      const line = captionLine(s?.caption.template ?? '', text, cast.you || t('chat.you'), cast.character?.name ?? '');
      if (s?.caption.edit !== false) setDescribed({ text: line });
      else setDraft(draft ? `${draft}\n${line}` : line);
      return line;
    } catch (e) { fail(e); return ''; }
  };

  /** Stop the picture ComfyUI is working on now (the Vesper job and the ComfyUI prompt). */
  const stop = async () => {
    try { await cancelGeneration(); } catch (e) { fail(e); } finally { setDrawing(null); }
  };

  /** The shown version through the local matte: a new transparent version, the original kept. */
  const matteMessage = async (message: any) => {
    const { d, files, prompts, at } = versions(message);
    const file = files[at];
    if (!file) return;
    try {
      setDrawing('matte');
      const made = await removeBackground(file, d.by?.id ?? null, false);
      const old = prompts[at] ?? d.prompt ?? '';
      await act({ type: 'message-insert', kind: 'image-state', targetId: message.entryId, files: [...files, made.file], at: files.length, prompts: [...prompts, `${old} [transparent]`.trim()] });
    } catch (e) { fail(e); } finally { setDrawing(null); }
  };

  const ui = (
    <>
      {editing && <PromptDialog prompt={editing} styles={s?.styles ?? []} style={s?.style ?? ''} onClose={() => setEditing(null)}
        onDraw={p => { setEditing(null); insert(p, editing.character).catch(fail); }} />}
      {albumOpen && <AlbumDialog cast={cast} chatId={chatId} act={act} onClose={() => setAlbumOpen(false)} />}
      {studioOpen && <StudioDialog cast={cast} chatId={chatId} act={act} onClose={() => setStudioOpen(false)} />}
      {settingsOpen && cast.settings && <ImageSettingsDialog settings={cast.settings} onSaved={next => cast.setSettingsNow(next)} onClose={() => setSettingsOpen(false)} onByKind={() => { setSettingsOpen(false); setWorkflowsOpen(true); }}
        chat={cast.binding ? { own: cast.binding.data.images ?? {}, save: images => cast.saveBinding({ data: { images } }) } : undefined} />}
      {workflowsOpen && cast.settings && <WorkflowsDialog settings={cast.settings} onSaved={next => cast.setSettingsNow(next)} onClose={() => setWorkflowsOpen(false)} />}
      {described && (
        <Dialog open onOpenChange={(o: boolean) => { if (!o) setDescribed(null); }}>
          <DialogContent>
            <DialogHeader><DialogTitle>{t('pics.caption_review')}</DialogTitle><DialogDescription>{t('pics.caption_review_help')}</DialogDescription></DialogHeader>
            <Textarea rows={6} value={described.text} aria-label={t('pics.caption_review')} onInput={(e: Event) => setDescribed({ text: (e.currentTarget as HTMLTextAreaElement).value })} />
            <DialogFooter>
              <Button variant="ghost" onClick={() => setDescribed(null)}>{t('common.cancel')}</Button>
              <Button variant="primary" icon="check" onClick={() => { setDraft(draft ? `${draft}\n${described.text}` : described.text); setDescribed(null); }}>{t('pics.caption_use')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );

  return { s, drawing, imagine, swipe, revise, paint, remove, asScene, asSprite, paintScene, describeData, stop, matteMessage, openSettings: () => setSettingsOpen(true), openAlbum: () => setAlbumOpen(true), openStudio: () => setStudioOpen(true), openWorkflows: () => setWorkflowsOpen(true), ui };
}

export type Pictures = ReturnType<typeof usePictures>;

/** The 🎨 menu: a picture of a mode; the style; the settings. */
export function PicturesMenu({ pics, cast, draft }: { pics: Pictures; cast: Cast; draft: string }) {
  const s = pics.s;
  const file = useRef<HTMLInputElement>(null);
  // Alt+P opens it in the chat in front (an anchor in this chat's bar tells whether it is the visible one).
  const [open, setOpen] = useState(false);
  const here = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.code !== 'KeyP' || !here.current?.checkVisibility()) return;
      e.preventDefault();
      setOpen(o => !o);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  const onCharacter = (m: Mode) => cast.active || m === 'free' || m === 'me';
  return (
    <>
      <span ref={here} class="vesper-pics-anchor" aria-hidden="true" />
      {pics.drawing && <Button iconOnly variant="ghost" icon="stop" title={t('pics.stop_generation')} onClick={() => pics.stop().catch(() => {})} />}
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger><Button iconOnly variant="ghost" icon="configAiImages" disabled={Boolean(pics.drawing)} title={pics.drawing ? t('pics.drawing') : `${t('pics.menu')} (Alt+P)`} /></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuLabel>{t('pics.menu')}</DropdownMenuLabel>
          {MODES.map(m => (
            <DropdownMenuItem key={m} icon="brush" disabled={!onCharacter(m) || (m === 'free' && !draft.trim())} onClick={() => { pics.imagine(m); }}>{t(`pics.mode_${m}`)}</DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('pics.auto')}</DropdownMenuLabel>
          {AUTOMATIC.map(a => (
            <DropdownMenuItem key={a.key} className="vesper-menu-switch" disabled={!s || !cast.active} onClick={() => s && api<Settings>('/ai-chat/roleplay', { images: a.flip(s) }, 'PUT').then(cast.setSettingsNow, () => {})}>
              <span>{t(a.label)}</span><Switch checked={Boolean(s && a.on(s))} aria-hidden="true" tabIndex={-1} />
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="eye" onClick={() => file.current?.click()}>{t('pics.describe_file')}</DropdownMenuItem>
          <DropdownMenuItem icon="image" disabled={!cast.active} onClick={pics.openAlbum}>{t('album.open')}</DropdownMenuItem>
          <DropdownMenuItem icon="sparkles" disabled={!cast.active} onClick={pics.openStudio}>{t('studio.open')}</DropdownMenuItem>
          <DropdownMenuItem icon="layers" disabled={!s || (s.engine !== 'comfyui' && s.engine !== 'workflow')} onClick={pics.openWorkflows}>{t('pics.workflows')}</DropdownMenuItem>
          {s && s.styles.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t('pics.style')}</DropdownMenuLabel>
              <DropdownMenuRadioItem checked={!s.style} onClick={() => api<Settings>('/ai-chat/roleplay', { images: { style: '' } }, 'PUT').then(cast.setSettingsNow)}>{t('pics.style_none')}</DropdownMenuRadioItem>
              {s.styles.map(st => (
                <DropdownMenuRadioItem key={st.name} checked={s.style === st.name} onClick={() => api<Settings>('/ai-chat/roleplay', { images: { style: st.name } }, 'PUT').then(cast.setSettingsNow)}>{st.name}</DropdownMenuRadioItem>
              ))}
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="settings" onClick={pics.openSettings}>{t('pics.settings')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input ref={file} type="file" accept="image/*" hidden onChange={(e: any) => {
        const f: File | undefined = e.currentTarget.files?.[0];
        e.currentTarget.value = '';
        if (!f) return;
        const reader = new FileReader();
        reader.onload = () => { pics.describeData(String(reader.result), draft.trim()); };
        reader.readAsDataURL(f);
      }} />
    </>
  );
}

/** The prompt edited before it is drawn (SillyTavern's "edit prompts before generation"). */
function PromptDialog({ prompt, styles, style, onDraw, onClose }: { prompt: Prompt; styles: { name: string }[]; style: string; onDraw: (p: Prompt) => void; onClose: () => void }) {
  const [p, setP] = useState(prompt);
  const set = (patch: Partial<Prompt>) => setP(x => ({ ...x, ...patch }));
  const num = (e: any) => Number(e.currentTarget.value) || 0;
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t('pics.edit_title', { mode: t(`pics.mode_${p.mode}`) })}</DialogTitle><DialogDescription>{style ? t('pics.edit_style', { style }) : t('pics.edit_help')}</DialogDescription></DialogHeader>
        <Stack gap={3}>
          <Field orientation="vertical"><FieldLabel>{t('pics.prompt')}</FieldLabel><Textarea rows={5} value={p.prompt} aria-label={t('pics.prompt')} onInput={(e: Event) => set({ prompt: (e.currentTarget as HTMLTextAreaElement).value })} /></Field>
          <Field orientation="vertical"><FieldLabel>{t('pics.negative')}</FieldLabel><Textarea rows={2} value={p.negative} aria-label={t('pics.negative')} onInput={(e: Event) => set({ negative: (e.currentTarget as HTMLTextAreaElement).value })} /></Field>
          <Row gap={2} wrap>
            <Field orientation="vertical"><FieldLabel>{t('pics.width')}</FieldLabel><Input type="number" size="sm" value={p.width} onChange={(e: any) => set({ width: num(e) })} /></Field>
            <Field orientation="vertical"><FieldLabel>{t('pics.height')}</FieldLabel><Input type="number" size="sm" value={p.height} onChange={(e: any) => set({ height: num(e) })} /></Field>
            <Field orientation="vertical"><FieldLabel>{t('pics.seed')}</FieldLabel><Input type="number" size="sm" value={p.seed ?? -1} onChange={(e: any) => set({ seed: Number(e.currentTarget.value) })} /></Field>
          </Row>
          {styles.length > 0 && <TypographyMuted>{t('pics.styles_n', { n: styles.length })}</TypographyMuted>}
        </Stack>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" icon="brush" disabled={!p.prompt.trim()} onClick={() => onDraw(p)}>{t('pics.draw')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A picture in the chat: its swipes, its prompt, used as the scene, described, downloaded. */
export function PictureLine({ message, pics, busy }: { message: any; pics: Pictures; busy: boolean }) {
  const { d, files, prompts, at } = versions(message);
  const file = files[at];
  const [said, setSaid] = useState('');
  const [change, setChange] = useState<string | null>(null);
  const [brushing, setBrushing] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorFile, setEditorFile] = useState<string | null>(null);
  const [editorData, setEditorData] = useState<Record<string, any>>({ mode: 'sketch' });
  const [maskPrompt, setMaskPrompt] = useState('');
  const [maskBusy, setMaskBusy] = useState(false);
  // Deleted after ten seconds, undone with one click until then (no "are you sure").
  const [leaving, setLeaving] = useState<number | null>(null);
  useEffect(() => () => { if (leaving) clearTimeout(leaving); }, [leaving]);
  if (!file) return null;
  const remove = () => setLeaving(window.setTimeout(() => { setLeaving(null); pics.remove(message); }, 10_000));
  const undo = () => { if (leaving) clearTimeout(leaving); setLeaving(null); };
  const pictureSrc = fileUrl(file);
  const ensurePictureEditor = (src: string, force = false) => {
    if (!src || (!force && editorFile === src)) return;
    setEditorFile(src);
    setEditorData({ mode: 'sketch' });
    const img = new window.Image();
    const setInitial = (w: number, h: number) => setEditorData({ mode: 'sketch', pages: drawingPagesFromImage(src, w, h) });
    img.onload = () => setInitial(img.naturalWidth || 1024, img.naturalHeight || 1024);
    img.onerror = () => setInitial(1024, 1024);
    img.src = src;
  };
  const applyPictureMask = async () => {
    const asked = maskPrompt.trim();
    if (!file || !asked || maskBusy) return;
    setMaskBusy(true);
    try {
      const mask = await drawingMaskDataUrl(editorData);
      if (!mask) { setSaid(t('pics.brush_help')); return; }
      await pics.paint(message, asked, mask, { editor: true, denoise: 0.75 });
      setEditorFile(null);
      setEditorData({ mode: 'sketch' });
      setMaskPrompt('');
      setEditorOpen(false);
      setViewerOpen(false);
    } catch (e: any) {
      setSaid(errorText(e?.code ?? e?.message ?? String(e)));
    } finally {
      setMaskBusy(false);
    }
  };
  const redo = () => { const asked = change?.trim(); if (!asked) return; setChange(null); rememberChange(asked); pics.revise(message, asked); };
  // Where the first version's words came from (a later one was rewritten: its own words).
  const sources = at === 0 || prompts[at] === d.prompt ? (d.sources ?? []) as { from: string; name?: string | null; words: string }[] : [];
  // The line it was drawn from, beside its prompt: the words both have (a picture of another moment shows at once).
  const shared = d.line ? sharedWords(d.line, prompts[at] ?? '') : [];
  return (
    <Stack gap={1} className="vesper-picture">
      <Row gap={1}>
        <Badge variant="outline">🎨 {d.by?.name ?? 'Vesper'} · {t(`pics.mode_${d.mode ?? 'free'}`)}</Badge>
        {d.hidden && <Badge variant="outline">{t('pics.hidden')}</Badge>}
        {d.rating && <Badge variant={d.rating === 'explicit' ? 'destructive' : d.rating === 'suggestive' ? 'secondary' : 'outline'} title={t('pics.s_nsfw_help')}>{t(`pics.rating_${d.rating}`)}</Badge>}
        <Spacer />
        {files.length > 0 && (
          <Row gap={0} align="center" className="vesper-swipes">
            <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" disabled={at <= 0 || busy} title={t('chat.swipe_prev')} onClick={() => pics.swipe(message, -1)} />
            <TypographyMuted>{at + 1}/{files.length}</TypographyMuted>
            <Button iconOnly size="sm" variant="ghost" icon="chevronRight" disabled={busy || Boolean(pics.drawing)} title={at + 1 < files.length ? t('chat.swipe_next') : t('pics.again')} onClick={() => pics.swipe(message, 1)} />
          </Row>
        )}
        {/* Apart from the rest: the shown version (or the picture, if it is the only one), undone for ten seconds. */}
        {leaving
          ? <Button size="sm" variant="danger" icon="undo" onClick={undo}>{t('pics.delete_undo')}</Button>
          : <Button size="sm" variant="ghost" iconOnly icon="trash" disabled={busy} title={t(files.length > 1 ? 'pics.delete_version' : 'pics.delete')} onClick={remove} />}
      </Row>
      <button type='button' class='vesper-picture-image-button' title={t('pics.brush_title')} onClick={() => { ensurePictureEditor(pictureSrc); setViewerOpen(true); }}>
        <SimpleImage src={fileUrl(file)} alt={d.prompt ?? ''} title={d.prompt} fit='contain' expandable={false} className='vesper-picture-image' />
      </button>
      <Row gap={1} wrap>
        <Button size="sm" variant="ghost" icon="image" onClick={() => pics.asScene(file).catch(() => {})}>{t('pics.as_scene')}</Button>
        {d.mood && d.by?.id && <Button size="sm" variant="ghost" icon="user" title={t('pics.as_sprite_help')} onClick={() => pics.asSprite(file, d.by.id, d.mood).then(key => setSaid(key ? t('pics.sprite_set', { key }) : ''), () => {})}>{t('pics.as_sprite', { mood: d.mood })}</Button>}
        <Button size="sm" variant="ghost" icon="eye" onClick={() => { setSaid('…'); caption({ file }).then(setSaid, (e: any) => setSaid(errorText(e?.code ?? e?.message ?? String(e)))); }}>{t('pics.describe')}</Button>
        {(pics.s?.engine === 'comfyui' || pics.s?.engine === 'workflow') && (
          <Button size="sm" variant="ghost" icon="eraser" disabled={busy || Boolean(pics.drawing)} title={t('pics.remove_background_help')} onClick={() => pics.matteMessage(message).catch(() => {})}>{t('pics.remove_background')}</Button>
        )}
        {pics.drawing && <Button size="sm" variant="danger" icon="stop" title={t('pics.stop_generation')} onClick={() => pics.stop().catch(() => {})}>{t('pics.stop_generation')}</Button>}
        <Button size="sm" variant="ghost" icon="download" onClick={() => { const a = document.createElement('a'); a.href = fileUrl(file); a.download = `picture-${d.seed ?? at}.png`; a.click(); }}>{t('pics.download')}</Button>
      </Row>
      {said && <TypographyMuted className="vesper-picture-caption">{said}</TypographyMuted>}
      <Row gap={1} align="start" className="vesper-picture-prompt-row">
        {prompts[at] && (
          <details class="vesper-picture-prompt"><summary>{t('pics.prompt')}</summary><span>{prompts[at]}</span>
            {d.line && (
              <div class="vesper-picture-line">
                <b>{t('pics.from_line')}</b> {d.line}
                <TypographyMuted>{shared.length ? t('pics.shared_words', { n: shared.length, words: shared.slice(0, 8).join(', ') }) : t('pics.shared_none')}</TypographyMuted>
              </div>
            )}
            {sources.length > 0 && (
              <ul class="vesper-picture-sources">
                {sources.map(p => <li key={p.from}><b>{SOURCE_ICON[p.from]} {t(`pics.source_${p.from}`, { name: p.name ?? '' })}</b> {p.words}</li>)}
              </ul>
            )}
          </details>
        )}
        <Spacer />
        {change === null && <Button size="sm" variant="ghost" icon="edit" disabled={busy || Boolean(pics.drawing) || !prompts[at]} title={t('pics.change_help')} onClick={() => setChange('')}>{t('pics.change')}</Button>}
      </Row>
      {bothWays(prompts[at] ?? '', d.negative ?? '').length > 0 && <TypographyMuted>{t('pics.both_ways', { words: bothWays(prompts[at] ?? '', d.negative ?? '').join(', ') })}</TypographyMuted>}
      {brushing && <BrushDialog file={file} canEdit={Boolean(d.by?.id)} onClose={() => setBrushing(false)} onPaint={(mask, asked, how) => { setBrushing(false); setChange(null); rememberChange(asked); pics.paint(message, asked, mask, how); }} />}
      {change !== null && (
        <Row gap={1} wrap>
          {favoriteChanges().map(c => <Button key={c} size="sm" variant="secondary" icon="star" disabled={Boolean(pics.drawing)} title={t('pics.change_yours')} onClick={() => { setChange(null); rememberChange(c); pics.revise(message, c); }}>{c}</Button>)}
          {QUICK_CHANGES.map(q => <Button key={q} size="sm" variant="outline" disabled={Boolean(pics.drawing)} onClick={() => { setChange(null); pics.revise(message, t(`pics.change_quick_${q}`)); }}>{t(`pics.change_quick_${q}`)}</Button>)}
        </Row>
      )}
      {change !== null && (
        <Row gap={1} align="center">
          <Input size="sm" value={change} placeholder={t('pics.change_placeholder')} aria-label={t('pics.change')}
            onInput={(e: Event) => setChange((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') redo(); if (e.key === 'Escape') setChange(null); }} />
          <Button size="sm" variant="primary" icon="brush" disabled={!change.trim() || Boolean(pics.drawing)} onClick={redo}>{t('pics.change_go')}</Button>
          <Button size="sm" variant="outline" icon="brush" disabled={Boolean(pics.drawing)} title={t('pics.brush_help')} onClick={() => setBrushing(true)}>{t('pics.brush')}</Button>
          <Button size="sm" variant="ghost" onClick={() => setChange(null)}>{t('common.cancel')}</Button>
        </Row>
      )}
    {viewerOpen && file && (
      <ImageViewer
        open
        onOpenChange={(o: boolean) => { setViewerOpen(o); if (!o) setEditorOpen(false); }}
        items={files.map((f: string, i: number) => ({ src: fileUrl(f), title: `${i + 1}/${files.length}`, subtitle: prompts[i] || d.prompt || '', meta: { prompt: prompts[i], negative: d.negative, seed: d.seed, mode: d.mode, rating: d.rating, line: d.line }, compare: i > 0 ? { src: fileUrl(files[i - 1]), title: t('pics.compare_previous') } : undefined }))}
        index={at}
        onIndexChange={(i: number) => { if (i !== at) { if (editorOpen) ensurePictureEditor(fileUrl(files[i]), true); Promise.resolve(pics.swipe(message, i - at)).catch(() => {}); } }}
        checker={true}
        status={maskBusy ? 'processing' : pics.drawing ? 'drawing-image' : undefined}
        onTools={() => { ensurePictureEditor(pictureSrc, true); setEditorOpen(o => !o); }}
        toolsActive={editorOpen}
        toolsTitle={t('pics.brush_help')}
        statusText={maskBusy || pics.drawing ? t('pics.drawing') : undefined}
        side={editorOpen ? (
          <Stack gap={2} style={{ minWidth: 360, maxWidth: 520 }}>
            <Textarea rows={2} value={maskPrompt} placeholder={t('pics.change_placeholder')} aria-label={t('pics.change')} onInput={(e: Event) => setMaskPrompt((e.currentTarget as HTMLTextAreaElement).value)} />
            <Row gap={1} wrap>
              <Button size='sm' variant='primary' icon='brush' disabled={maskBusy || busy || Boolean(pics.drawing) || !maskPrompt.trim()} onClick={() => { applyPictureMask().catch(() => {}); }}>{t('pics.change_go')}</Button>
              <Button size='sm' variant='ghost' icon='close' onClick={() => setEditorOpen(false)}>{t('common.cancel')}</Button>
            </Row>
            <DrawingBlock data={editorData} onChange={(next: any) => setEditorData(next)} />
          </Stack>
        ) : undefined}
        actions={(
          <Row gap={1} wrap>
            <Button size='sm' variant='ghost' icon='download' onClick={() => { const a = document.createElement('a'); a.href = pictureSrc; a.download = `picture-${d.seed ?? at}.png`; a.click(); }}>{t('pics.download')}</Button>
          </Row>
        )}
      />
    )}
    </Stack>
  );
}

/** The pictures' settings: engine, ComfyUI (vesper's workflow or the person's, with placeholders), prefixes, styles, captioning. */
function ImageSettingsDialog({ settings, onSaved, onClose, onByKind, chat }: {
  settings: Settings; onSaved: (s: Settings) => void; onClose: () => void; onByKind: () => void;
  /** This chat's own picture settings (over these), when the dialog was opened from a chat. */
  chat?: { own: ChatImages; save: (patch: ChatImages) => Promise<unknown> };
}) {
  const [s, setS] = useState<ImageSettings>(settings.images);
  const [own, setOwn] = useState<ChatImages>(chat?.own ?? {});
  const saveOwn = (patch: ChatImages) => { setOwn(x => ({ ...x, ...patch })); chat?.save(patch).catch(() => {}); };
  const ownSelect = (key: keyof ChatImages, options: [string, string][]) => (
    <NativeSelect value={String(own[key] ?? '')} aria-label={t(`pics.chat_${key}`)} onChange={(e: any) => saveOwn({ [key]: e.currentTarget.value || null } as ChatImages)}>
      <option value="">{t('pics.chat_inherit')}</option>
      {options.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </NativeSelect>
  );
  // A checkpoint tried (a quick small picture), and the last graph ComfyUI was sent.
  const [tried, setTried] = useState<{ file?: string; error?: string; busy?: boolean }>({});
  const [graph, setGraph] = useState<string | null>(null);
  const tryModel = () => {
    const fam = familyOf(s.comfy_model ?? '');
    setTried({ busy: true });
    draw({ prompt: [fam?.prefix, '1girl, upper body, smile, looking at viewer, simple background'].filter(Boolean).join(', '), negative: [fam?.negative, s.negative].filter(Boolean).join(', '), width: 512, height: 768, steps: 14, model: s.comfy_model, mode: 'free' })
      .then(d => { setTried({ file: d.file }); save({ samples: { ...(s.samples ?? {}), [s.comfy_model]: d.file } } as any); },
        (e: any) => setTried({ error: errorText(e?.code ?? e?.message ?? String(e)) }));
  };
  const save = (patch: Partial<ImageSettings>) => {
    setS(x => ({ ...x, ...patch }));
    return api<Settings>('/ai-chat/roleplay', { images: patch }, 'PUT').then(onSaved, () => {});
  };
  const text = (key: keyof ImageSettings, rows = 1) => (
    rows > 1
      ? <Textarea rows={rows} value={String(s[key] ?? '')} aria-label={t(`pics.s_${key}`)} onInput={(e: Event) => setS(x => ({ ...x, [key]: (e.currentTarget as HTMLTextAreaElement).value }))} onBlur={(e: Event) => save({ [key]: (e.currentTarget as HTMLTextAreaElement).value } as any)} />
      : <Input value={String(s[key] ?? '')} aria-label={t(`pics.s_${key}`)} onInput={(e: Event) => setS(x => ({ ...x, [key]: (e.currentTarget as HTMLInputElement).value }))} onBlur={(e: Event) => save({ [key]: (e.currentTarget as HTMLInputElement).value } as any)} />
  );
  const flag = (key: 'edit_before' | 'interactive' | 'auto_scene' | 'extend_free' | 'auto_selfie' | 'nsfw' | 'likeness' | 'check_likeness' | 'transparent_sprites') => (
    <Field orientation="horizontal">
      <Switch checked={Boolean(s[key])} onCheckedChange={(on: boolean) => save({ [key]: on } as any)} id={`pics-${key}`} />
      <Stack gap={0}><FieldLabel htmlFor={`pics-${key}`}>{t(`pics.s_${key}`)}</FieldLabel><FieldDescription>{t(`pics.s_${key}_help`)}</FieldDescription></Stack>
    </Field>
  );
  const captionSet = (patch: Partial<ImageSettings['caption']>) => save({ caption: { ...s.caption, ...patch } });
  // What %model% can be, as ComfyUI lists it for the node that takes it; typed by hand when ComfyUI is away.
  const [models, setModels] = useState<string[] | null>(null);
  const [samples, setSamples] = useState<Record<string, string>>({});
  // Which general workflow draws now (vesper's or the person's): said plainly, no guessing.
  const [inUse, setInUse] = useState('');
  useEffect(() => {
    if (s.engine !== 'comfyui' && s.engine !== 'workflow') return;
    api<{ models: string[]; samples?: Record<string, string> }>('/ai-chat/images/models').then(r => { setModels(r.models); setSamples(r.samples ?? {}); }, () => setModels(null));
    api<{ workflow: Record<string, unknown>; own: boolean }>('/ai-chat/images/workflow')
      .then(r => setInUse(r.own ? t('pics.flow_in_use_own', { n: Object.keys(r.workflow ?? {}).length }) : t('pics.flow_in_use_vesper')), () => setInUse(''));
  }, [s.engine]);
  const modelPicker = (list: string[]) => {
    const folders = list.reduce<Record<string, string[]>>((all, m) => { const at = m.lastIndexOf('/'); (all[at < 0 ? '' : m.slice(0, at)] ??= []).push(m); return all; }, {});
    // Each model with its family (what style suits it), a sample next to the picker.
    const option = (m: string) => { const fam = familyOf(m); return <option key={m} value={m}>{m.slice(m.lastIndexOf('/') + 1)}{fam ? ` · ${fam.family}` : ''}</option>; };
    return (
      <NativeSelect value={s.comfy_model} aria-label={t('pics.s_comfy_model')} onChange={(e: any) => save({ comfy_model: e.currentTarget.value })}>
        {!list.includes(s.comfy_model) && <option value={s.comfy_model}>{t('pics.model_missing', { name: s.comfy_model || '—' })}</option>}
        {Object.entries(folders).map(([folder, ms]) => (folder ? <optgroup key={folder} label={folder}>{ms.map(option)}</optgroup> : ms.map(option)))}
      </NativeSelect>
    );
  };
  const inFlow = used(s.workflow || '');
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t('pics.settings')}</DialogTitle><DialogDescription>{t('pics.settings_help')}</DialogDescription></DialogHeader>
        <Stack gap={3} overflow="scroll-y" className="vesper-pics-settings">
          {chat && (
            <Stack gap={2} className="vesper-pics-chat">
              <FieldLabel>{t('pics.chat_own')}</FieldLabel>
              <FieldDescription>{t('pics.chat_own_help')}</FieldDescription>
              <Grid min="160px" gap={2}>
                <Field orientation="vertical"><FieldLabel>{t('pics.chat_nsfw_ceiling')}</FieldLabel>
                  {ownSelect('nsfw_ceiling', (['safe', 'suggestive', 'explicit'] as const).map(r => [r, t(`pics.rating_${r}`)]))}</Field>
                <Field orientation="vertical"><FieldLabel>{t('pics.chat_writer')}</FieldLabel>
                  {ownSelect('writer', (['writer', 'tool', 'character'] as const).map(w => [w, t(`pics.writer_${w}`)]))}</Field>
                <Field orientation="vertical"><FieldLabel>{t('pics.chat_comfy_model')}</FieldLabel>
                  {ownSelect('comfy_model', (models ?? []).map(m => [m, m.slice(m.lastIndexOf('/') + 1)]))}</Field>
                <Field orientation="vertical"><FieldLabel>{t('pics.chat_style')}</FieldLabel>
                  {ownSelect('style', (s.styles ?? []).map(st => [st.name, st.name]))}</Field>
              </Grid>
            </Stack>
          )}
          <Field orientation="vertical">
            <FieldLabel>{t('pics.s_engine')}</FieldLabel>
            <NativeSelect value={s.engine} aria-label={t('pics.s_engine')} onChange={(e: any) => save({ engine: e.currentTarget.value })}>
              {(['comfyui', 'workflow', 'a1111', 'pollinations'] as const).map(k => <option key={k} value={k}>{t(`pics.engine_${k}`)}</option>)}
            </NativeSelect>
            {s.engine === 'pollinations' && <FieldDescription>{t('pics.engine_cloud_warning')}</FieldDescription>}
          </Field>
          {s.engine === 'pollinations' && <Field orientation="vertical"><FieldLabel>{t('pics.s_pollinations_key')}</FieldLabel>{text('pollinations_key' as any)}</Field>}
          {(s.engine === 'comfyui' || s.engine === 'workflow') && (
            <Field orientation="vertical"><FieldLabel>{t('pics.s_comfy_model')}</FieldLabel>
              <Row gap={2} align="center">
                <Stack gap={1} grow className="vesper-pics-model">{models?.length ? modelPicker(models) : text('comfy_model')}
                  <Row gap={1} align="center">
                    <Button size="sm" variant="ghost" icon="play" disabled={tried.busy} title={t('pics.try_model_help')} onClick={tryModel}>{tried.busy ? t('pics.drawing') : t('pics.try_model')}</Button>
                    {tried.error && <TypographyMuted>{tried.error}</TypographyMuted>}
                  </Row>
                </Stack>
                {(() => {
                  const sample = tried.file ?? samples[s.comfy_model] ?? s.samples?.[s.comfy_model];
                  return sample ? <img class="vesper-pics-sample" src={fileUrl(sample)} alt={t('pics.model_sample', { name: s.comfy_model })} title={t('pics.model_sample', { name: s.comfy_model })} /> : null;
                })()}
              </Row>
            </Field>
          )}
          {(s.engine === 'comfyui' || s.engine === 'workflow') && (
            <Row gap={2} wrap>
              <Button size="sm" variant="outline" icon="externalLink" title={t('pics.open_in_comfy_help')} onClick={() => api<{ workflow: unknown; own: boolean }>('/ai-chat/images/workflow').then(r => { navigate({ view: 'comfyui', data: { workflow: r.workflow, name: t(r.own ? 'pics.flow_own' : 'pics.flow_vesper') } }); onClose(); }, () => {})}>{t('pics.open_in_comfy')}</Button>
              <Button size="sm" variant="ghost" icon="layers" onClick={onByKind}>{t('pics.workflows')}</Button>
              {inUse && <Badge variant="outline">{t('pics.flow_in_use', { which: inUse })}</Badge>}
              <Button size="sm" variant="ghost" icon="code" title={t('pics.last_graph_help')}
                onClick={() => (graph !== null ? setGraph(null) : api<{ graph: unknown }>('/ai-chat/images/last-graph').then(r => setGraph(r.graph ? JSON.stringify(r.graph, null, 2) : t('pics.last_graph_none')), () => {}))}>{t('pics.last_graph')}</Button>
              {/* The checkpoint's family draws best with its own words: one click adds them as a style, picked. */}
              {(() => {
                const fam = familyOf(s.comfy_model ?? '');
                if (!fam || (s.styles ?? []).some(st => st.name === fam.family)) return null;
                return <Button size="sm" variant="outline" icon="sparkles" title={t('pics.family_style_help', { family: fam.family, prefix: fam.prefix })}
                  onClick={() => save({ styles: [...(s.styles ?? []), { name: fam.family, prefix: fam.prefix, negative: fam.negative, explicit: fam.explicit, suggestive: fam.suggestive }], style: fam.family } as any)}>{t('pics.family_style', { family: fam.family })}</Button>;
              })()}
            </Row>
          )}
          {graph !== null && <pre class="vesper-pics-graph">{graph}</pre>}
          {/* Model profiles: a checkpoint with its words, steps and sampler, one click to use it everywhere (chat, Studio, Atelier, agents). */}
          <Row gap={1} wrap align="center" className="vesper-pics-profiles">
            <FieldLabel>{t('pics.profiles')}</FieldLabel>
            {Object.entries(s.profiles ?? {}).filter(([, p]) => p).map(([n, p]) => (
              <Badge key={n} variant={p!.comfy_model === s.comfy_model && p!.prefix === s.prefix ? 'default' : 'outline'} title={t('pics.profile_use', { name: n })}
                onClick={() => { save(p as Partial<ImageSettings>); }} onRemove={() => { save({ profiles: { ...s.profiles, [n]: null } } as any); }} removeLabel={t('pics.profile_remove')}>{n}</Badge>
            ))}
            <Button size="sm" variant="ghost" icon="plus" title={t('pics.profile_keep_help')}
              onClick={() => { const n = familyOf(s.comfy_model ?? '')?.family ?? s.comfy_model.slice(s.comfy_model.lastIndexOf('/') + 1).replace(/\.[a-z]+$/i, ''); save({ profiles: { ...(s.profiles ?? {}), [n]: Object.fromEntries(PROFILE_KEYS.map(k => [k, s[k]])) } } as any); }}>{t('pics.profile_keep')}</Button>
          </Row>
          {s.engine === 'a1111' && <Field orientation="vertical"><FieldLabel>{t('pics.s_a1111_url')}</FieldLabel>{text('a1111_url')}</Field>}
          {s.engine === 'workflow' && (
            <Stack gap={2}>
              <Field orientation="vertical"><FieldLabel>{t('pics.s_workflow')}</FieldLabel><FieldDescription>{t('pics.s_workflow_help')}</FieldDescription>{text('workflow', 8)}</Field>
              <Row gap={1} wrap>{PLACEHOLDERS.map(p => <Badge key={p} variant={inFlow.has(p) ? 'default' : 'outline'} title={t(inFlow.has(p) ? 'pics.ph_used' : 'pics.ph_unused')}>{inFlow.has(p) ? '✅' : '❌'} %{p}%</Badge>)}</Row>
              <FieldLabel>{t('pics.custom')}</FieldLabel>
              {(s.custom ?? []).map((c, i) => (
                <Row key={i} gap={1}>
                  <Input size="sm" value={c.find} placeholder="find" onChange={(e: any) => save({ custom: s.custom.map((x, j) => (j === i ? { ...x, find: e.currentTarget.value } : x)) })} />
                  <Input size="sm" value={c.replace} placeholder="replace" onChange={(e: any) => save({ custom: s.custom.map((x, j) => (j === i ? { ...x, replace: e.currentTarget.value } : x)) })} />
                  <Button iconOnly size="sm" variant="ghost" icon="trash" onClick={() => save({ custom: s.custom.filter((_, j) => j !== i) })} />
                </Row>
              ))}
              <Button size="sm" variant="ghost" icon="plus" onClick={() => save({ custom: [...(s.custom ?? []), { find: '', replace: '' }] })}>{t('pics.custom_add')}</Button>
            </Stack>
          )}
          <Field orientation="vertical"><FieldLabel>{t('pics.s_prefix')}</FieldLabel><FieldDescription>{t('pics.s_prefix_help')}</FieldDescription>{text('prefix', 2)}</Field>
          <Field orientation="vertical"><FieldLabel>{t('pics.s_negative')}</FieldLabel>{text('negative', 2)}</Field>
          <Grid min="120px" gap={2}>
            {(['steps', 'cfg', 'seed', 'width', 'height'] as const).map(k => (
              <Field key={k} orientation="vertical"><FieldLabel>{t(`pics.s_${k}`)}</FieldLabel>
                <Input type="number" size="sm" value={Number(s[k] ?? (k === 'width' || k === 'height' ? 1024 : 0))} onChange={(e: any) => save({ [k]: Number(e.currentTarget.value) } as any)} /></Field>
            ))}
          </Grid>
          <Stack gap={2}>
            <FieldLabel>{t('pics.styles')}</FieldLabel>
            {s.styles.map((st, i) => (
              <Row key={i} gap={1} wrap>
                <Input size="sm" value={st.name} placeholder={t('pics.style_name')} onChange={(e: any) => save({ styles: s.styles.map((x, j) => (j === i ? { ...x, name: e.currentTarget.value } : x)) })} />
                <Input size="sm" value={st.prefix} placeholder={t('pics.s_prefix')} onChange={(e: any) => save({ styles: s.styles.map((x, j) => (j === i ? { ...x, prefix: e.currentTarget.value } : x)) })} />
                <Input size="sm" value={st.negative} placeholder={t('pics.s_negative')} onChange={(e: any) => save({ styles: s.styles.map((x, j) => (j === i ? { ...x, negative: e.currentTarget.value } : x)) })} />
                <Button iconOnly size="sm" variant="ghost" icon="trash" onClick={() => save({ styles: s.styles.filter((_, j) => j !== i) })} />
              </Row>
            ))}
            <Button size="sm" variant="ghost" icon="plus" onClick={() => save({ styles: [...s.styles, { name: t('pics.style_new'), prefix: '', negative: '' }] })}>{t('pics.style_add')}</Button>
          </Stack>
          <Field orientation="vertical">
            <FieldLabel>{t('pics.s_in_prompt')}</FieldLabel>
            <NativeSelect value={s.in_prompt} aria-label={t('pics.s_in_prompt')} onChange={(e: any) => save({ in_prompt: e.currentTarget.value })}>
              <option value="text">{t('pics.in_prompt_text')}</option><option value="hidden">{t('pics.in_prompt_hidden')}</option>
            </NativeSelect>
          </Field>
          {flag('edit_before')}{flag('interactive')}{flag('auto_scene')}{flag('extend_free')}{flag('nsfw')}{flag('likeness')}{flag('check_likeness')}
          {(s.engine === 'comfyui' || s.engine === 'workflow') && flag('transparent_sprites')}
          {(s.engine === 'comfyui' || s.engine === 'workflow') && s.transparent_sprites && (
            <Stack gap={2}>
              <Field orientation="vertical">
                <FieldLabel>{t('pics.s_bg_removal_model')}</FieldLabel>
                <NativeSelect value={s.bg_removal_model ?? 'isnet-anime: anime illustrations'} aria-label={t('pics.s_bg_removal_model')} onChange={(e: any) => save({ bg_removal_model: e.currentTarget.value })}>
                  {['isnet-anime: anime illustrations', 'isnet-general-use: general purpose', 'u2net: general purpose', 'u2netp: lightweight general purpose', 'u2net_human_seg: human segmentation', 'silueta: very small u2net'].map(m => <option key={m} value={m}>{m}</option>)}
                </NativeSelect>
                <FieldDescription>{t('pics.s_bg_removal_model_help')}</FieldDescription>
              </Field>
              <Field orientation="vertical">
                <FieldLabel>{t('pics.s_bg_removal_provider')}</FieldLabel>
                <NativeSelect value={s.bg_removal_provider ?? 'CPU'} aria-label={t('pics.s_bg_removal_provider')} onChange={(e: any) => save({ bg_removal_provider: e.currentTarget.value as any })}>
                  {['CPU', 'CUDA', 'ROCM', 'DirectML', 'OpenVINO', 'CoreML', 'Tensorrt', 'Azure'].map(p => <option key={p} value={p}>{p}</option>)}
                </NativeSelect>
                <FieldDescription>{t('pics.s_bg_removal_provider_help')}</FieldDescription>
              </Field>
            </Stack>
          )}
          <Stack gap={2}>
            <FieldLabel>{t('pics.auto')}</FieldLabel>
            <FieldDescription>{t('pics.auto_help')}</FieldDescription>
            <Field orientation="vertical">
              <FieldLabel>{t('pics.s_writer')}</FieldLabel>
              <NativeSelect value={s.writer ?? 'writer'} aria-label={t('pics.s_writer')} onChange={(e: any) => save({ writer: e.currentTarget.value })}>
                <option value="writer">{t('pics.writer_writer')}</option>
                <option value="tool">{t('pics.writer_tool')}</option>
                <option value="character">{t('pics.writer_character')}</option>
              </NativeSelect>
              <FieldDescription>{t('pics.s_writer_help')}</FieldDescription>
            </Field>
            <Row gap={2} wrap align="end">
              <Field orientation="vertical"><FieldLabel>{t('pics.s_auto_every')}</FieldLabel>
                <Input type="number" size="sm" min={0} max={50} value={Number(s.auto_every ?? 0)} onChange={(e: any) => save({ auto_every: Math.max(0, Math.min(50, Number(e.currentTarget.value) || 0)) })} /></Field>
              <Field orientation="vertical"><FieldLabel>{t('pics.s_auto_mode')}</FieldLabel>
                <NativeSelect value={s.auto_mode ?? 'last'} aria-label={t('pics.s_auto_mode')} onChange={(e: any) => save({ auto_mode: e.currentTarget.value })}>
                  {(['auto', 'last', 'scene', 'you', 'face', 'background'] as const).map(m => <option key={m} value={m}>{t(`pics.mode_${m}`)}</option>)}
                </NativeSelect></Field>
              <Field orientation="vertical"><FieldLabel>{t('pics.s_auto_per_hour')}</FieldLabel>
                <Input type="number" size="sm" min={0} max={120} value={Number(s.auto_per_hour ?? 0)} onChange={(e: any) => save({ auto_per_hour: Math.max(0, Math.min(120, Number(e.currentTarget.value) || 0)) })} /></Field>
            </Row>
            {flag('auto_selfie')}
          </Stack>
          <LocalModels />
          <Stack gap={2}>
            <FieldLabel>{t('pics.caption')}</FieldLabel>
            <Textarea rows={2} value={s.caption.prompt} aria-label={t('pics.caption_prompt')} onBlur={(e: Event) => captionSet({ prompt: (e.currentTarget as HTMLTextAreaElement).value })} />
            <Input value={s.caption.template} aria-label={t('pics.caption_template')} onBlur={(e: Event) => captionSet({ template: (e.currentTarget as HTMLInputElement).value })} />
            <Field orientation="vertical">
              <FieldLabel>{t('pics.caption_model')}</FieldLabel><FieldDescription>{t('pics.caption_model_help')}</FieldDescription>
              <Input value={s.caption.model ?? ''} placeholder="llamacpp" aria-label={t('pics.caption_model')} onBlur={(e: Event) => captionSet({ model: (e.currentTarget as HTMLInputElement).value.trim() })} />
            </Field>
            {(['auto', 'edit', 'replace'] as const).map(k => (
              <Field key={k} orientation="horizontal">
                <Switch checked={Boolean(s.caption[k])} onCheckedChange={(on: boolean) => captionSet({ [k]: on })} id={`cap-${k}`} />
                <Stack gap={0}><FieldLabel htmlFor={`cap-${k}`}>{t(`pics.caption_${k}`)}</FieldLabel><FieldDescription>{t(`pics.caption_${k}_help`)}</FieldDescription></Stack>
              </Field>
            ))}
          </Stack>
        </Stack>
        <DialogFooter><Button variant="primary" onClick={onClose}>{t('common.accept')}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The local models the director, picture prompts and captions use: each one's state; the one picked goes first. */
function LocalModels() {
  const [models, setModels] = useState<LocalModel[] | null>(null);
  useEffect(() => { localModels().then(setModels, () => setModels([])); }, []);
  const picked = models?.find(m => m.picked)?.id ?? '';
  return (
    <Field orientation="vertical">
      <FieldLabel>{t('pics.local_model')}</FieldLabel>
      <FieldDescription>{t('pics.local_model_help')}</FieldDescription>
      <NativeSelect value={picked} aria-label={t('pics.local_model')} onChange={(e: any) => pickLocalModel(e.currentTarget.value).then(setModels, () => {})}>
        <option value="">{t('pics.local_model_first')}</option>
        {(models ?? []).map(m => <option key={`${m.base} ${m.id}`} value={m.id}>{m.id}</option>)}
      </NativeSelect>
      <Stack gap={0}>
        {models === null ? <TypographyMuted>…</TypographyMuted> : models.map(m => (
          <Row key={`${m.base} ${m.id}`} gap={1} align="center" wrap className="vesper-local-model">
            <span class={`vesper-local-dot${m.up ? ' is-up' : ''}`} aria-hidden="true" />
            <span>{m.id}</span>
            <TypographyMuted>{m.base}</TypographyMuted>
            <Spacer />
            {m.vision && <Badge variant="outline">{t('pics.local_vision')}</Badge>}
            {m.last && <Badge variant="secondary">{t('pics.local_last')}</Badge>}
            <Badge variant={m.up ? 'outline' : 'destructive'}>{t(m.up ? 'pics.local_up' : 'pics.local_down')}</Badge>
          </Row>
        ))}
      </Stack>
    </Field>
  );
}
