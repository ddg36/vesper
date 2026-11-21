// A character's sprites: a picture per emotion (the visual novel shows the one
// its last reply feels), brought in with its card (Chub's pack, a CharX's or
// RisuAI's emotions), from a sprite pack.zip, one by one; and the scene
// behind them. A line typed here shows which one it would pick.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { ButtonGroup, ButtonGroupSeparator } from '/ui/components/basics/button-group/ButtonGroup.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { DropZone } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { ImageViewer, SimpleImage } from '/ui/components/basics/image/Image.tsx';
import { Sketch } from '/ui/components/basics/sketch/Sketch.tsx';
import { DrawingBlock, drawingMaskDataUrl, drawingPagesFromImage } from '../../../../shared/DrawingBlock.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import type { CardData } from '../../scripts/characters/card.ts';
import { attachSprites, chubSprites, fetchVia, fromLinks, spritePack, type Sprite } from '../../scripts/characters/porting.ts';
import { baseLabel, chubPacks, chubPath, LABELS, labelOf, spriteFor, spriteOf } from '../../scripts/characters/sprites.ts';
import { comfyUp, generate, stopComfy } from '../../scripts/characters/comfy.ts';
import { composeBasePrompt, composeExpressionPrompt, EXPRESSION_LOOKS, expressionJobs, nextBaseKey, PREVIEW, type ExpressionJob } from '../../scripts/characters/expressions.ts';
import { drawExpressions, editOneDetailed, spriteMatteState, spritesTransparent } from '../../scripts/characters/drawExpressions.ts';
import { dequeue, enqueue, useQueued } from '../../scripts/characters/spriteQueue.ts';
import { editImage, removeBackground } from '../../scripts/characters/images.ts';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { api } from '../../../../api';
import { fileUrl, uploadPicture, type Library, type Rec } from '../../scripts/characters/useLibrary.ts';

const BUILTIN_SPRITE_PRESETS = [
  { id: 'strict_identity', prompt: 'keep face, hair, outfit, camera and lighting identical; change only expression' },
  { id: 'vn_soft', prompt: 'soft anime lighting, visual novel style, clean lineart, simple background' },
  { id: 'exaggerated', prompt: 'exaggerated anime expression, dynamic pose, strong emotion, readable silhouette' },
  { id: 'close_up', prompt: 'close-up portrait, head and shoulders, looking at viewer' },
  { id: 'full_body', prompt: 'full body, standing pose, feet visible, simple background' },
  { id: 'plain_background', prompt: 'solid white background, no scenery, no props' },
  { id: 'keep_outfit', prompt: 'do not change outfit, hair, accessories or camera' },
];

function getChubUrl(rec: Rec<CardData>): string {
 const src = rec.data.source_url?? '';
 if (chubPath(src)) return src;
 // try to rebuild from extensions.chub.full_path which exists even when source_url was empty (old imports)
 const ext: any = (rec.data as any).extensions?? {};
 const chub: any = ext.chub?? {};
 const fp = chub.full_path || chub.fullPath || chub.full_path || (rec.data as any).full_path;
 if (fp && typeof fp === 'string' && fp.includes('/')) {
 return `https://chub.ai/characters/${fp}`;
 }
 return '';
}

function SpriteDrawLayer({ ctx }: any) {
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
        <button type='button' class={ctx.active ? 'is-active' : ''} onClick={() => ctx.setActive(!ctx.active)}>{ctx.active ? 'stop' : 'draw'}</button>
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
          label='sprite draw layer'
          preserveAspectRatio='none'
        />
      </div>
    </>
  );
}
export function ExpressionsPanel({ lib, rec, onNotice }: { lib: Library; rec: Rec<CardData>; onNotice: (text: string) => void }) {
 const fail = (e: any) => onNotice(errorText(e?.code?? e?.message?? String(e)));
 const [busy, setBusy] = useState(false);
 const [syncing, setSyncing] = useState(false);
 const [line, setLine] = useState('');
 const picker = useRef<HTMLInputElement>(null);
 const [target, setTarget] = useState<string | null>(null);
 const expressions = rec.data.expressions?? {};
 // Which clothes the grid shows and draws: the card's own, or one of its named outfits ("joy@kimono").
 const [outfit, setOutfit] = useState('');
 const queue = useQueued();
 const outfits = rec.data.outfits ?? {};
 const suffix = outfit ? `@${outfit}` : '';
 const labels = outfit
  ? LABELS.map(l => `${l}${suffix}`)
  : [...LABELS,...Object.keys(expressions).filter(k =>!(LABELS as readonly string[]).includes(k) && !k.includes('@'))];
 const tried = line.trim()? spriteOf(expressions, line) : null;
 const chubUrl = getChubUrl(rec);
 const isChub =!!chubUrl &&!!chubPath(chubUrl);
 const source = rec.data.source_url?? '';
 const site = isChub ? 'Chub AI' : /wyvern\.chat\/characters\//.test(source) ? 'Wyvern' : /pygmalion\.chat\/character\//.test(source) ? 'Pygmalion' : null;

 const bring = async (sprites: Sprite[], backdrop?: Sprite) => {
 setBusy(true);
 try {
 const n = await attachSprites(lib, rec, sprites, backdrop);
 onNotice(n || backdrop? t('chars.sprites_imported', { n }) : t('chars.sprites_none'));
 } catch (e) { fail(e); } finally { setBusy(false); }
 };
 const fromFiles = async (files: File[]) => {
 const sprites: Sprite[] = [];
 for (const f of files) {
 if (/\.zip$/i.test(f.name)) sprites.push(...(await spritePack(f)));
 else sprites.push({ label: labelOf(f.name), load: async () => f });
 }
 await bring(sprites);
 };
 const dataRef = useRef<any>(rec.data);
 useEffect(() => { dataRef.current = rec.data; }, [rec.data]);
 const save = (data: Partial<CardData> | Record<string, unknown>) => saveWithProfile(data as Record<string, unknown>).catch(fail);
 // The data is merged on the server: null takes a sprite away.
 const without = (label: string) => ({ [label]: null });
 const packs = chubPacks((rec.data as any).extensions?.chub);
 const usePack = async (i: number) => {
  setBusy(true);
  try {
   await lib.save('character', rec.id, { data: { expressions: null } });
   const n = await attachSprites(lib, { ...rec, data: { ...rec.data, expressions: {} } }, fromLinks(packs[i].emotions));
   onNotice(t('chars.sprites_pack_used', { name: packs[i].name, n }));
  } catch (e) { fail(e); } finally { setBusy(false); }
 };
 const [gallery, setGallery] = useState<{ url: string; name: string }[] | null>(null);
 const galleryOf = isChub ? `path=${encodeURIComponent(chubPath(chubUrl) ?? '')}` : `url=${encodeURIComponent(source)}`;
 const openGallery = () => api<{ images: { url: string; name: string }[] }>(`/ai-chat/gallery?${galleryOf}`).then(g => setGallery(g.images ?? []), fail);
 /** A picture of the site's gallery as one of the sprites, the scene, or into the character's gallery. */
 const useAs = async (url: string, as: string) => {
  const id = await uploadPicture(await fetchVia(url));
  if (as === '#scene') await save({ background: id });
  else if (as === '#gallery') await save({ gallery: [...(rec.data.gallery ?? []), id] });
  else await save({ expressions: { [as]: id } });
 };

 const syncFromChub = async () => {
 if (!chubUrl) { onNotice(t('chars.sprites_no_source')); return; }
 setSyncing(true);
 setBusy(true);
 try {
 const pack = await chubSprites(chubUrl);
 const count = pack.sprites?.length?? 0;
 if (!count &&!pack.backdrop) {
 onNotice(t('chars.sprites_none_chub'));
 return;
 }
 const n = await attachSprites(lib, rec, pack.sprites?? [], pack.backdrop);
 onNotice(t('chars.sprites_synced', { n: n || count }));
 } catch (e) {
 fail(e);
 } finally {
 setSyncing(false);
 setBusy(false);
 }
 };

 // ComfyUI draws the expressions (below) and the scene from the card.
 const [making, setMaking] = useState<{ done: number; total: number; step?: 'looks'; current?: string } | null>(null);
 // Three drawn first to judge the look; three more of one emotion to pick from.
 const [preview, setPreview] = useState<{ key: string; file: string }[] | null>(null);
 const [candidates, setCandidates] = useState<{ key: string; files: string[] } | null>(null);
 const stopRef = useRef(false);
 const [stopping, setStopping] = useState(false);
 const [spriteEdit, setSpriteEdit] = useState<{ label: string; file: string } | null>(null);
 const [editPrompt, setEditPrompt] = useState('');
 const [editTransparent, setEditTransparent] = useState(false);
 const [editTransparentAvailable, setEditTransparentAvailable] = useState(false);
 const [matting, setMatting] = useState<string | null>(null);
 const settings = (rec.data as any).sprite_settings ?? {};
 const baseVariations = (rec.data as any).base_variations ?? {};
 const spriteMeta = (rec.data as any).sprite_meta ?? {};
 const [setPrompt, setSetPrompt] = useState(String(settings.set_prompt ?? ''));
 const [applySetPromptTo, setApplySetPromptTo] = useState<'base' | 'expressions' | 'both'>((settings.apply_set_prompt_to as any) || 'base');
 const [baseVariation, setBaseVariation] = useState(String(settings.base_variation ?? ''));
 const [baseEdit, setBaseEdit] = useState<{ prompt: string; transparent: boolean } | null>(null);
 const [promptView, setPromptView] = useState<{ title: string; text: string } | null>(null);
 const [batch, setBatch] = useState<{ done: number; total: number; current: string; kind: 'matte' | 'edit' } | null>(null);
 const [setEdit, setSetEdit] = useState<{ prompt: string; transparent: boolean } | null>(null);
 const [vnPreview, setVnPreview] = useState<{ label: string; file: string; line: string } | null>(null);
 const [negativePrompt, setNegativePrompt] = useState(String(settings.negative_prompt ?? ''));
 const [editSeed, setEditSeed] = useState<number | ''>('');
 const [editSeedLocked, setEditSeedLocked] = useState(false);
 const spriteFavorites = (rec.data as any).sprite_favorites ?? {};
 const presets = (rec.data as any).sprite_presets ?? [];
 const profiles = (rec.data as any).sprite_profiles ?? [];
 const [profileId, setProfileId] = useState('');
 const [profileName, setProfileName] = useState('');
 const [referenceView, setReferenceView] = useState(false);
 const [viewerOpen, setViewerOpen] = useState(false);
 const [viewerIndex, setViewerIndex] = useState(0);
 const [viewerAnnotations, setViewerAnnotations] = useState<Record<string, any[]>>({});
 const [viewerEditorOpen, setViewerEditorOpen] = useState(false);
 const [viewerEditorData, setViewerEditorData] = useState<Record<string, any>>({});
 const [viewerMaskPrompt, setViewerMaskPrompt] = useState('');
 const [viewerMaskBusy, setViewerMaskBusy] = useState(false);
 const [renamingProfile, setRenamingProfile] = useState<string | null>(null);
 const [renameValue, setRenameValue] = useState('');
 const profilePicker = useRef<HTMLInputElement>(null);
 const mergeCardData = (base: any, patch: any) => {
  const out = { ...(base ?? {}) };
  for (const k of Object.keys(patch ?? {})) {
   const v = patch[k];
   if (v && typeof v === 'object' && !Array.isArray(v) && ['expressions', 'sprite_meta', 'sprite_favorites', 'base_variations', 'sprite_settings', 'outfits'].includes(k)) out[k] = { ...((base ?? {})[k] ?? {}), ...(v as any) };
   else out[k] = v;
  }
  return out;
 };
 const profileSnapshot = (data: any) => ({
  outfit,
  base_variation: String(data?.sprite_settings?.base_variation ?? baseVariation ?? ''),
  set_prompt: String(data?.sprite_settings?.set_prompt ?? setPrompt ?? ''),
  negative_prompt: String(data?.sprite_settings?.negative_prompt ?? negativePrompt ?? ''),
  apply_set_prompt_to: ((data?.sprite_settings?.apply_set_prompt_to as any) ?? applySetPromptTo ?? 'base') as 'base' | 'expressions' | 'both',
  expressions: data?.expressions ?? {},
  sprite_meta: data?.sprite_meta ?? {},
  sprite_favorites: data?.sprite_favorites ?? {},
  base_variations: data?.base_variations ?? {},
  background: data?.background ?? null,
 });
 const activeProfilePatch = (data: any) => {
  if (!profileId) return {};
  const list = Array.isArray(data?.sprite_profiles) ? data.sprite_profiles : [];
  const idx = list.findIndex((p: any) => p.id === profileId);
  if (idx < 0) return {};
  const updated = { ...list[idx], ...profileSnapshot(data) };
  return { sprite_profiles: list.map((p: any, i: number) => i === idx ? updated : p) };
 };
 async function saveWithProfile(patch: Record<string, unknown>) {
  const base = dataRef.current ?? {};
  const skip = Object.prototype.hasOwnProperty.call(patch, 'sprite_profiles');
  const merged = mergeCardData(base, patch);
  const full = skip ? patch : { ...patch, ...activeProfilePatch(merged) };
  dataRef.current = mergeCardData(base, full);
  const updated = await lib.save('character', rec.id, { data: full as Record<string, unknown> });
  dataRef.current = (updated as any)?.data ?? mergeCardData(base, full);
 }
 useEffect(() => {
  const d: any = rec.data ?? {};
  dataRef.current = d;
  const list = Array.isArray(d.sprite_profiles) ? d.sprite_profiles : [];
  const defId = String(d.sprite_settings?.default_profile ?? '');
  if (!list.length) {
   const id = 'default';
   const p = { id, name: t('chars.sprites_profile_default_name'), created_at: Date.now(), ...profileSnapshot(d) };
   const patch = { sprite_profiles: [p], sprite_settings: { ...(d.sprite_settings ?? {}), default_profile: id } };
   dataRef.current = { ...d, ...patch };
   setProfileId(id);
   lib.save('character', rec.id, { data: patch as any }).catch(fail);
   return;
  }
  const active = (defId && list.some((p: any) => p.id === defId)) ? defId : ((profileId && list.some((p: any) => p.id === profileId)) ? profileId : list[0].id);
  setProfileId(active);
  const p = list.find((x: any) => x.id === active);
  if (p) {
   setOutfit(String(p.outfit ?? ''));
   setBaseVariation(String(p.base_variation ?? ''));
   setSetPrompt(String(p.set_prompt ?? ''));
   setNegativePrompt(String(p.negative_prompt ?? ''));
   setApplySetPromptTo((p.apply_set_prompt_to as any) || 'base');
  }
 }, []);
 const [compare, setCompare] = useState<{ label: string; current: string; candidate: string } | null>(null);
 const checkStop = () => { if (stopRef.current) throw new Error('images.cancelled'); };
 const stop = () => {
  stopRef.current = true;
  setStopping(true);
  stopComfy().finally(() => setStopping(false));
 };
 const promptSetForExpressions = () => (applySetPromptTo === 'base' ? '' : setPrompt.trim());
 const negativeForApi = () => negativePrompt.trim();
 const editOne = (job: ExpressionJob, base: string, transparent: boolean) => editOneDetailed(rec, job, base, transparent, promptSetForExpressions(), '', negativeForApi()).then(r => r.file);
 // A picture of its gallery as the body (a card that came with a gallery but no sprites).
 const [picked, setPicked] = useState<string | null>(null);
 const baseOf = () => {
  if (outfit) return outfits[outfit]?.cover ?? null;
  const bv = baseVariations[baseVariation]?.file;
  return bv ?? picked ?? rec.avatar ?? null;
 };
 const activeProfile = (profiles as any[]).find((p: any) => p.id === profileId);
 const profileTitle = String(activeProfile?.name ?? profileName ?? t('chars.sprites_profile_default_name'));
 const spriteItems: any[] = labels.map((label: string) => {
   const id = expressions[label];
   if (!id) return null;
   const meta = spriteMeta[label] ?? {};
   const baseFile = baseOf();
   return {
     id: label,
     src: fileUrl(id),
     title: baseLabel(label),
     subtitle: profileTitle + (outfit ? ` · ${outfit}` : ''),
     transparent: Boolean(meta.transparent),
     meta: {
       file: id,
       mode: meta.mode,
       seed: meta.seed,
       base: meta.base,
       parent: meta.parent,
       prompt: meta.prompt,
       negative: meta.negative_prompt ?? meta.negative,
       created_at: meta.created_at,
     },
     compare: baseFile && baseFile !== id ? { src: fileUrl(baseFile), title: 'base' } : undefined,
   };
 }).filter(Boolean);
 const ensureViewerEditor = (item: any, force = false) => {
   if (!item?.id) return;
   const src = item.src || (item.meta?.file ? fileUrl(item.meta.file) : '');
   if (!src) return;
   if (!force && viewerEditorData[item.id]) return;
   setViewerEditorData(prev => ({ ...prev, [item.id]: { mode: 'sketch' } }));
   const img = new window.Image();
   const setInitial = (w: number, h: number) => setViewerEditorData(prev => ({ ...prev, [item.id]: { mode: 'sketch', pages: drawingPagesFromImage(src, w, h) } }));
   img.onload = () => setInitial(img.naturalWidth || 1024, img.naturalHeight || 1024);
   img.onerror = () => setInitial(1024, 1024);
   img.src = src;
  };
 const applyViewerMask = async (item: any) => {
  const file = item?.meta?.file;
  const data = item ? viewerEditorData[item.id] : null;
  const prompt = viewerMaskPrompt.trim() || String(spriteMeta[item?.id]?.prompt ?? '');
  if (!file || !data || !prompt) { onNotice(t('chars.sprite_edit_prompt')); return; }
  setViewerMaskBusy(true);
  try {
   const mask = await drawingMaskDataUrl(data);
   if (!mask) { onNotice(t('chars.sprite_mask_no_draw')); return; }
   const made: any = await api('/ai-chat/images/inpaint', { file, mask, prompt, negative: negativeForApi(), character: rec.id, denoise: 0.75, transparent: Boolean(spriteMeta[item.id]?.transparent) });
   const candidateFile = String(made?.file ?? '');
   if (!candidateFile) throw new Error('images.empty');
   setCandidates(c => (c && c.key === item.id ? { ...c, files: [...c.files, candidateFile] } : { key: item.id, files: [candidateFile] }));
   setViewerMaskPrompt('');
   setViewerEditorData(prev => { const next = { ...prev }; delete next[item.id]; return next; });
   ensureViewerEditor(item, true);
   onNotice(t('chars.sprites_audit_candidates', { n: 1 }));
  } finally { setViewerMaskBusy(false); }
 };

 const makePreview = async () => {
  const base = baseOf();
  if (!base) { onNotice(t('chars.sprites_need_avatar')); return; }
  if (!(await comfyUp())) { onNotice(t('chars.comfy_down')); return; }
  stopRef.current = false;
  const transparent = await spritesTransparent();
  const jobs = expressionJobs({}, 1, true, Math.floor(Math.random() * 1_000_000_000), outfit).filter(j => PREVIEW.includes(j.label));
  setPreview([]);
  try {
   for (const [i, job] of jobs.entries()) {
    checkStop();
    setMaking({ done: i, total: jobs.length, current: job.key });
    const made = await editOneDetailed(rec, job, base, transparent, promptSetForExpressions(), '', negativeForApi());
    checkStop();
    setPreview(p => [...(p ?? []), { key: job.key, file: made.file }]);
   }
  } catch (e) { fail(e); } finally { setMaking(null); stopRef.current = false; }
 };
 const moreOf = async (key: string) => {
  const base = baseOf();
  if (!base) return;
  const [job] = expressionJobs({}, 1, true, 0, outfit).filter(j => j.label === baseLabel(key));
  if (!job) return;
  stopRef.current = false;
  const transparent = await spritesTransparent();
  setCandidates({ key, files: [] });
  try {
   for (let i = 0; i < 3; i++) {
    checkStop();
    setMaking({ done: i, total: 3, current: key });
    const made = await editOneDetailed(rec, { ...job, seed: Math.floor(Math.random() * 1_000_000_000) }, base, transparent, promptSetForExpressions(), '', negativeForApi());
    checkStop();
    setCandidates(c => (c ? { ...c, files: [...c.files, made.file] } : c));
   }
  } catch (e) { fail(e); } finally { setMaking(null); stopRef.current = false; }
 };
 // One body, every emotion over it: the portrait (only what is missing) or a new body drawn first
 // from the looks (all of them again), each emotion × variation an edit of it (Qwen Image Edit).
 const [variations, setVariations] = useState(1);
 const [fresh, setFresh] = useState(false);
 const makeExpressions = async () => {
  if (!(await comfyUp())) { onNotice(t('chars.comfy_down')); return; }
  if (!fresh && !baseOf()) { onNotice(t('chars.sprites_need_avatar')); return; }
  stopRef.current = false;
  // The preview kept: its pictures are the set's, the rest drawn after them.
  const kept = Object.fromEntries((preview ?? []).map(p => [p.key, p.file]));
  setPreview(null);
  try { await drawExpressions(rec, { variations, fresh, replace: false, outfit, base: baseOf(), kept, setPrompt: promptSetForExpressions(), applySetPromptTo, negative: negativeForApi() }, save, setMaking, () => stopRef.current); } catch (e) { fail(e); } finally { setMaking(null); stopRef.current = false; }
 };
 const matteAll = async () => {
  const targets = labels.filter(l => expressions[l]);
  if (!targets.length) { onNotice(t('chars.sprites_matte_all_none')); return; }
  const { can } = await spriteMatteState();
  if (!can) { onNotice(t('chars.sprite_matte_engine')); return; }
  if (!(await comfyUp())) { onNotice(t('chars.comfy_down')); return; }
  setBusy(true);
  let done = 0;
  try {
   for (const label of targets) {
    const file = expressions[label];
    if (!file) continue;
    setBatch({ done, total: targets.length, current: label, kind: 'matte' });
    const made = await removeBackground(file, rec.id, false);
    await save({ expressions: { [label]: made.file }, sprite_meta: { [label]: { ...(spriteMeta[label] ?? {}), mode: 'matte', parent: file, transparent: true, created_at: Date.now() } } });
    done++;
   }
   onNotice(t('chars.sprites_matte_all_done', { n: done }));
  } catch (e) { fail(e); } finally { setBatch(null); setBusy(false); }
 };
 const regenerateAll = async () => {
  if (!(await comfyUp())) { onNotice(t('chars.comfy_down')); return; }
  if (!baseOf()) { onNotice(t('chars.sprites_need_avatar')); return; }
  stopRef.current = false;
  setPreview(null);
  try { await drawExpressions(rec, { variations, fresh: false, replace: true, outfit, base: baseOf(), kept: undefined, setPrompt: promptSetForExpressions(), applySetPromptTo, negative: negativeForApi() }, save, setMaking, () => stopRef.current); } catch (e) { fail(e); } finally { setMaking(null); stopRef.current = false; }
 };
 const makeScene = async () => {
  if (!(await comfyUp())) { onNotice(t('chars.comfy_down')); return; }
  stopRef.current = false;
  setBusy(true);
  setMaking({ done: 0, total: 1, current: 'scene' });
  try {
   const about = (rec.data.scenario || rec.data.description || rec.name).replace(/\s+/g, ' ').slice(0, 220);
   const blob = await generate(`visual novel background, ${about}, no people, detailed scenery, anime style, cinematic lighting`, { width: 1216, height: 704 });
   checkStop();
   await save({ background: await uploadPicture(blob) });
  } catch (e) { fail(e); } finally { setMaking(null); setBusy(false); stopRef.current = false; }
 };
 // The pack as Pi's own face: its moods from the same emotions, every state.
 const asPiAvatar = async () => {
  const MOODS: Record<string, string> = { happy: 'joy', sad: 'sadness', surprised: 'surprise', annoyed: 'annoyance', curious: 'curiosity', focused: 'neutral' };
  const neutral = spriteFor(expressions, 'neutral') ?? rec.avatar;
  const images: Record<string, string> = {};
  for (const state of ['ready', 'thinking', 'speaking', 'working', 'listening', 'error', 'sleeping']) {
   if (neutral) images[state] = neutral;
   for (const [mood, label] of Object.entries(MOODS)) { const id = spriteFor(expressions, label); if (id) images[`${state}:${mood}`] = id; }
  }
  try {
   const config = await api<any>('/ai-chat/avatar');
   await api('/ai-chat/avatar', { ...config, name: rec.name, images }, 'PUT');
   onNotice(t('chars.sprites_pi_avatar', { name: rec.name }));
  } catch (e) { fail(e); }
 };
 const matteOne = async (label: string, file: string) => {
  const { can } = await spriteMatteState();
  if (!can) { onNotice(t('chars.sprite_matte_engine')); return; }
  if (!(await comfyUp())) { onNotice(t('chars.comfy_down')); return; }
  setBusy(true);
  setMatting(label);
  try {
   const made = await removeBackground(file, rec.id, false);
   await save({ expressions: { [label]: made.file }, sprite_meta: { [label]: { ...(spriteMeta[label] ?? {}), mode: 'matte', parent: file, transparent: true, created_at: Date.now() } } });
   onNotice(t('chars.sprite_matte_done', { emotion: baseLabel(label) }));
  } catch (e) { fail(e); } finally { setMatting(null); setBusy(false); }
 };
 const regenerateOne = async (label: string, file: string) => {
  const { can } = await spriteMatteState();
  if (!can) { onNotice(t('chars.sprite_matte_engine')); return; }
  const base = baseOf() ?? file;
  if (!base) { onNotice(t('chars.sprites_need_avatar')); return; }
  const [job] = expressionJobs({}, 1, true, 0, outfit).filter(j => j.label === baseLabel(label));
  if (!job) return;
  stopRef.current = false;
  setBusy(true);
  setMaking({ done: 0, total: 1, current: label });
  try {
   checkStop();
   const made = await editOneDetailed(rec, { ...job, seed: Math.floor(Math.random() * 1_000_000_000) }, base, true, promptSetForExpressions(), '', negativeForApi());
   checkStop();
   await save({ expressions: { [label]: made.file }, sprite_meta: { [label]: { mode: 'regenerate_transparent', base, prompt: made.prompt, set_prompt: promptSetForExpressions(), seed: made.seed, transparent: true, outfit, created_at: Date.now() } } });
  } catch (e) { fail(e); } finally { setMaking(null); setBusy(false); stopRef.current = false; }
 };
 const openSpriteEdit = async (label: string, file: string) => {
  const emotion = baseLabel(label);
  const look = (EXPRESSION_LOOKS as Record<string, { face: string; body?: string }> | undefined)?.[emotion];
  const { can, want } = await spriteMatteState();
  setEditTransparentAvailable(can);
  setEditTransparent(want);
  const meta = (rec.data as any).sprite_meta?.[label];
  setSpriteEdit({ label, file });
  setEditPrompt(String(meta?.custom_prompt ?? '') || (look ? `Change ${rec.name}'s expression to: ${look.face}${look.body ? `; and pose to: ${look.body}` : ''}` : ''));
  setEditSeed(typeof meta?.seed === 'number' ? meta.seed : '');
  setEditSeedLocked(typeof meta?.seed === 'number');
 };
 const applySpriteEdit = async () => {
  const asked = editPrompt.trim();
  if (!spriteEdit || !asked) return;
  const label = spriteEdit.label;
  const from = spriteEdit.file;
  setSpriteEdit(null);
  setBusy(true);
  try {
   const seed = editSeedLocked && editSeed !== '' && Number.isFinite(Number(editSeed)) ? Number(editSeed) : undefined;
   const made = await editImage({ character: rec.id, prompt: asked, from, keep: false, transparent: editTransparent, seed, negative: negativeForApi() || undefined });
   await save({ expressions: { [label]: made.file }, sprite_meta: { [label]: { ...(spriteMeta[label] ?? {}), mode: 'custom_edit', base: from, prompt: made.prompt, custom_prompt: asked, set_prompt: promptSetForExpressions(), negative_prompt: negativeForApi(), seed: made.seed, transparent: editTransparent, created_at: Date.now() } } });
  } catch (e) { fail(e); } finally { setBusy(false); }
 };
 const persistSpriteSettings = async (patch: Record<string, unknown> = {}) => {
  const currentSettings = (rec.data as any).sprite_settings ?? {};
  await save({ sprite_settings: { ...currentSettings, set_prompt: setPrompt.trim(), apply_set_prompt_to: applySetPromptTo, base_variation: baseVariation, negative_prompt: negativePrompt.trim(), ...patch } });
 };
 const saveSetPrompt = async () => {
  await persistSpriteSettings();
  onNotice(t('chars.sprites_set_saved'));
 };
 const openBaseEdit = async () => {
  const current = baseVariations[baseVariation];
  const { can, want } = await spriteMatteState();
  setEditTransparentAvailable(can);
  setBaseEdit({ prompt: String(current?.prompt ?? ''), transparent: current ? Boolean(current.transparent) : want });
 };
 const applyBaseEdit = async () => {
  const edit = baseEdit;
  const from = baseOf();
  const asked = edit?.prompt.trim();
  if (!edit || !asked) return;
  if (!from) { onNotice(t('chars.sprites_need_avatar')); return; }
  if (!(await comfyUp())) { onNotice(t('chars.comfy_down')); return; }
  const setForBase = applySetPromptTo === 'expressions' ? '' : setPrompt.trim();
  const prompt = composeBasePrompt(rec.name, asked, setForBase);
  setBaseEdit(null);
  setBusy(true);
  try {
   const made = await editImage({ character: rec.id, prompt, from, keep: false, transparent: edit.transparent, negative: negativeForApi() || undefined });
   const key = nextBaseKey(baseVariations);
   const label = `Variation ${key}`;
   const currentSettings = (rec.data as any).sprite_settings ?? {};
   await save({ base_variations: { [key]: { file: made.file, prompt: made.prompt, parent: from, transparent: edit.transparent, created_at: Date.now(), label } }, sprite_settings: { ...currentSettings, set_prompt: setPrompt.trim(), apply_set_prompt_to: applySetPromptTo, base_variation: key, negative_prompt: negativeForApi() } });
   setBaseVariation(key);
   onNotice(t('chars.base_created', { name: label }));
  } catch (e) { fail(e); } finally { setBusy(false); }
 };
 const viewPrompt = (label: string, file: string) => {
  const meta = spriteMeta[label] ?? {};
  const emotion = baseLabel(label);
  const look = (EXPRESSION_LOOKS as Record<string, { face: string; body?: string }> | undefined)?.[emotion];
  const computed = look ? composeExpressionPrompt({ name: rec.name, face: look.face, body: look.body, setPrompt: promptSetForExpressions(), customPrompt: String(meta.custom_prompt ?? '') }) : t('chars.prompt_no_meta');
  const lines = [
   `${t('chars.prompt_view_mode')}: ${meta.mode ?? 'unknown'}`,
   `${t('chars.prompt_view_base')}: ${meta.base ?? baseOf() ?? file}`,
   `${t('chars.prompt_view_seed')}: ${meta.seed ?? ''}`,
   `${t('chars.prompt_view_negative')}: ${meta.negative_prompt ?? negativeForApi() ?? ''}`,
   `${t('chars.prompt_view_transparent')}: ${String(meta.transparent ?? false)}`,
   '',
   String(meta.prompt ?? computed),
  ];
  setPromptView({ title: label, text: lines.join('\n') });
 };
 const copyPrompt = async () => {
  if (!promptView) return;
  try { await navigator.clipboard.writeText(promptView.text); onNotice(t('chars.prompt_copied')); } catch (e) { fail(e); }
 };

 const openSetEdit = async () => {
  const { can, want } = await spriteMatteState();
  setEditTransparentAvailable(can);
  setSetEdit({ prompt: '', transparent: want });
 };
 const applyToSet = async () => {
  const asked = setEdit?.prompt.trim();
  if (!setEdit || !asked) return;
  const targets = labels.filter(l => expressions[l]);
  if (!targets.length) { onNotice(t('chars.sprites_apply_set_none')); return; }
  const { can } = await spriteMatteState();
  if (setEdit.transparent && !can) { onNotice(t('chars.sprite_matte_engine')); return; }
  if (!(await comfyUp())) { onNotice(t('chars.comfy_down')); return; }
  setSetEdit(null);
  setBusy(true);
  let done = 0;
  try {
   for (const label of targets) {
    const file = expressions[label];
    if (!file) continue;
    setBatch({ done, total: targets.length, current: label, kind: 'edit' });
    const made = await editImage({ character: rec.id, prompt: asked, from: file, keep: false, transparent: setEdit.transparent, negative: negativeForApi() || undefined });
    await save({ expressions: { [label]: made.file }, sprite_meta: { [label]: { ...(spriteMeta[label] ?? {}), mode: 'batch_edit', base: file, prompt: made.prompt, custom_prompt: asked, set_prompt: promptSetForExpressions(), negative_prompt: negativeForApi(), seed: made.seed, transparent: setEdit.transparent, created_at: Date.now() } } });
    done++;
   }
   onNotice(t('chars.sprites_apply_set_done', { n: done }));
  } catch (e) { fail(e); } finally { setBatch(null); setBusy(false); }
 };
 const exportPack = async () => {
  try {
   const res = await fetch(`/api/ai-chat/characters/${rec.id}/sprites/export`);
   if (!res.ok) {
    const data = await res.json().catch(() => null);
    fail({ code: data?.error ?? 'backend.unreachable', detail: data?.detail });
    return;
   }
   const blob = await res.blob();
   const url = URL.createObjectURL(blob);
   const a = document.createElement('a');
   a.href = url;
   a.download = `${rec.name.replace(/[^A-Za-z0-9_-]+/g, '_')}_sprites.zip`;
   document.body.appendChild(a);
   a.click();
   a.remove();
   URL.revokeObjectURL(url);
   onNotice(t('chars.sprites_export_done'));
  } catch (e) { fail(e); }
 };
 const openVnPreview = (label: string, file: string) => setVnPreview({ label, file, line: line.trim() || t('chars.vn_preview_sample') });
 const currentBase = baseOf();
 const missingLabels = LABELS.filter(l => !expressions[outfit ? `${l}@${outfit}` : l]);
 const nonTransparent = labels.filter(l => expressions[l] && spriteMeta[l]?.transparent !== true);
 const oldBase = labels.filter(l => expressions[l] && spriteMeta[l]?.base && spriteMeta[l].base !== currentBase);
 const pendingCandidates = candidates?.files.length ?? 0;
 const hasAudit = (missingLabels.length > 0 && Boolean(currentBase)) || nonTransparent.length > 0 || oldBase.length > 0 || pendingCandidates > 0;
 const acceptCandidate = async (label: string, file: string) => {
  await save({ expressions: { [label]: file }, sprite_meta: { [label]: { ...(spriteMeta[label] ?? {}), mode: 'candidate_pick', base: currentBase ?? undefined, parent: file, created_at: Date.now() } } });
  setCandidates(c => (c && c.key === label ? null : c));
  setViewerEditorData(prev => { const next = { ...prev }; delete next[label]; return next; });
  if (viewerOpen) ensureViewerEditor({ id: label, src: fileUrl(file) }, true);
  onNotice(t('chars.sprite_candidate_used'));
 };
 const favoriteCandidate = async (label: string, file: string) => {
  const current = ((spriteFavorites[label] ?? []) as string[]).slice();
  if (current.includes(file)) { onNotice(t('chars.sprite_favorite_exists')); return; }
  await save({ sprite_favorites: { ...spriteFavorites, [label]: [...current, file] } });
  onNotice(t('chars.sprite_favorite_added'));
 };
 const rejectCandidate = (label: string, file: string) => {
  setCandidates(c => {
   if (!c || c.key !== label) return c;
   const files = c.files.filter(f => f !== file);
   return files.length ? { ...c, files } : null;
  });
 };
 const applyPresetPrompt = (prompt: string) => setSetPrompt(prev => prev.includes(prompt) ? prev : [prev.trim(), prompt].filter(Boolean).join('\n'));
 const savePreset = async () => {
  const prompt = setPrompt.trim();
  if (!prompt) return;
  const baseName = prompt.split('\n')[0].trim().slice(0, 32) || t('chars.sprites_preset');
  let name = baseName;
  let n = 2;
  while ((presets as any[]).some(p => p.name === name)) name = `${baseName} ${n++}`;
  await save({ sprite_presets: [...(presets as any[]), { name, prompt }] });
  onNotice(t('chars.sprites_preset_saved_toast'));
 };
 const deletePreset = async (name: string) => {
  await save({ sprite_presets: (presets as any[]).filter(p => p.name !== name) });
 };

 const loadProfile = async (id: string) => {
  const data = dataRef.current ?? {};
  const list = Array.isArray(data.sprite_profiles) ? data.sprite_profiles : [];
  const p = list.find((x: any) => x.id === id);
  if (!p) return;
  const current = profileId ? activeProfilePatch(data) : {};
  const settings = { ...(data.sprite_settings ?? {}), set_prompt: String(p.set_prompt ?? ''), apply_set_prompt_to: (p.apply_set_prompt_to as any) || 'base', base_variation: String(p.base_variation ?? ''), negative_prompt: String(p.negative_prompt ?? ''), default_profile: String(data.sprite_settings?.default_profile ?? id) };
  const patch: Record<string, unknown> = { ...current, sprite_settings: settings, expressions: p.expressions ?? {}, sprite_meta: p.sprite_meta ?? {}, sprite_favorites: p.sprite_favorites ?? {}, base_variations: p.base_variations ?? {}, background: p.background ?? null };
  dataRef.current = { ...data, ...patch };
  const updated = await lib.save('character', rec.id, { data: patch });
  dataRef.current = (updated as any)?.data ?? dataRef.current;
  setProfileId(id);
  setOutfit(String(p.outfit ?? ''));
  setBaseVariation(String(p.base_variation ?? ''));
  setSetPrompt(String(p.set_prompt ?? ''));
  setNegativePrompt(String(p.negative_prompt ?? ''));
  setApplySetPromptTo((p.apply_set_prompt_to as any) || 'base');
  setPicked(null);
  setPreview(null);
  setCandidates(null);
  onNotice(t('chars.sprites_profile_loaded', { name: p.name }));
 };
 const saveProfileWithName = async (nameArg: string) => {
  const data = dataRef.current ?? {};
  const list = Array.isArray(data.sprite_profiles) ? data.sprite_profiles : [];
  const existing = profileId ? list.find((p: any) => p.id === profileId) : null;
  const typed = nameArg.trim();
  const updating = Boolean(existing) && (!typed || typed === existing.name);
  const name = updating && existing ? existing.name : (typed || `${t('chars.sprites_profile')} ${list.length + 1}`);
  const id = updating && existing ? existing.id : String(Date.now());
  const p = { ...(existing ?? {}), ...profileSnapshot(data), id, name, created_at: updating && existing ? existing.created_at : Date.now() };
  const next = updating ? list.map((x: any) => (x.id === id ? p : x)) : [...list, p];
  const settings = { ...(data.sprite_settings ?? {}), default_profile: String(data.sprite_settings?.default_profile ?? (next.length === 1 ? id : '')) };
  const patch = { sprite_profiles: next, sprite_settings: settings };
  dataRef.current = { ...data, ...patch };
  const updated = await lib.save('character', rec.id, { data: patch });
  dataRef.current = (updated as any)?.data ?? dataRef.current;
  setProfileName('');
  setProfileId(id);
  onNotice(updating ? t('chars.sprites_profile_updated', { name }) : t('chars.sprites_profile_saved', { name }));
 };
 const saveProfile = () => saveProfileWithName(profileName);
 const setDefaultProfile = async (id: string) => {
  const data = dataRef.current ?? {};
  await save({ sprite_settings: { ...(data.sprite_settings ?? {}), default_profile: id || null } });
  onNotice(id ? t('chars.sprites_profile_set_default') : t('chars.sprites_profile_default_cleared'));
 };
 const deleteProfile = async (id: string) => {
  const data = dataRef.current ?? {};
  const list = (Array.isArray(data.sprite_profiles) ? data.sprite_profiles : []).filter((p: any) => p.id !== id);
  const oldDef = String(data.sprite_settings?.default_profile ?? '');
  const def = oldDef === id ? String(list[0]?.id ?? '') : oldDef;
  const settings: any = { ...(data.sprite_settings ?? {}), default_profile: def || null };
  const patch: Record<string, unknown> = { sprite_profiles: list, sprite_settings: settings };
  if (profileId === id) {
   const next = list.find((p: any) => p.id === def) ?? list[0];
   if (next) {
    settings.set_prompt = String(next.set_prompt ?? '');
    settings.apply_set_prompt_to = (next.apply_set_prompt_to as any) || 'base';
    settings.base_variation = String(next.base_variation ?? '');
    settings.negative_prompt = String(next.negative_prompt ?? '');
    settings.default_profile = String((next.id ?? def) || null);
    patch.expressions = next.expressions ?? {};
    patch.sprite_meta = next.sprite_meta ?? {};
    patch.sprite_favorites = next.sprite_favorites ?? {};
    patch.base_variations = next.base_variations ?? {};
    patch.background = next.background ?? null;
    setProfileId(String(next.id));
    setOutfit(String(next.outfit ?? ''));
    setBaseVariation(String(next.base_variation ?? ''));
    setSetPrompt(String(next.set_prompt ?? ''));
    setNegativePrompt(String(next.negative_prompt ?? ''));
    setApplySetPromptTo((next.apply_set_prompt_to as any) || 'base');
    setPicked(null);
    setPreview(null);
    setCandidates(null);
   } else {
    setProfileId('');
   }
  }
  dataRef.current = { ...data, ...patch };
  const updated = await lib.save('character', rec.id, { data: patch });
  dataRef.current = (updated as any)?.data ?? dataRef.current;
 };
 const selectBaseVariation = async (key: string) => {
  setBaseVariation(key);
  if (key === '') setPicked(null);
  setPreview(null);
  setCandidates(null);
  await persistSpriteSettings({ base_variation: key });
 };
 const profileThumb = (p: any): string | null => {
  const exprs = p?.expressions ?? {};
  const preferred = ['neutral', 'joy', 'smile', 'sadness', 'anger'];
  for (const k of preferred) if (typeof exprs[k] === 'string') return exprs[k];
  const first = Object.values(exprs).find(v => typeof v === 'string');
  if (first) return first as string;
  const bv = p?.base_variations ?? {};
  const selected = bv[p?.base_variation]?.file;
  if (typeof selected === 'string') return selected;
  const anyBv = Object.values(bv).find((v: any) => typeof v?.file === 'string');
  if (anyBv) return (anyBv as any).file;
  if (typeof p?.background === 'string') return p.background;
  return rec.avatar ?? null;
 };
 const startRenameProfile = (id: string) => {
  const data = dataRef.current ?? {};
  const list = Array.isArray(data.sprite_profiles) ? data.sprite_profiles : [];
  const p = list.find((x: any) => x.id === id);
  setRenamingProfile(id);
  setRenameValue(String(p?.name ?? ''));
 };
 const commitRenameProfile = async () => {
  const id = renamingProfile;
  if (!id) return;
  const name = renameValue.trim();
  if (!name) { setRenamingProfile(null); return; }
  const data = dataRef.current ?? {};
  const list = Array.isArray(data.sprite_profiles) ? data.sprite_profiles : [];
  await save({ sprite_profiles: list.map((p: any) => (p.id === id ? { ...p, name } : p)) });
  setRenamingProfile(null);
  onNotice(t('chars.sprites_profile_renamed', { name }));
 };
 const duplicateProfile = async (id: string) => {
  const data = dataRef.current ?? {};
  const list = Array.isArray(data.sprite_profiles) ? data.sprite_profiles : [];
  const src = list.find((p: any) => p.id === id);
  const base = id === profileId ? { ...src, ...profileSnapshot(data) } : src;
  const copy = { ...JSON.parse(JSON.stringify(base)), id: String(Date.now()), name: `${base.name} ${t('chars.sprites_profile_copy')}`, created_at: Date.now() };
  const idx = list.findIndex((p: any) => p.id === id);
  const next = [...list.slice(0, idx + 1), copy, ...list.slice(idx + 1)];
  await save({ sprite_profiles: next });
  await loadProfile(copy.id);
  onNotice(t('chars.sprites_profile_duplicated', { name: copy.name }));
 };
 const downloadJson = (obj: any, name: string) => {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
 };
 const collectProfileFileIds = (p: any) => {
  const out = new Set<string>();
  const add = (v: any) => { if (typeof v === 'string' && v) out.add(v); };
  Object.values(p?.expressions ?? {}).forEach(add);
  Object.values(p?.sprite_favorites ?? {}).forEach((arr: any) => (arr ?? []).forEach(add));
  Object.values(p?.base_variations ?? {}).forEach((bv: any) => add(bv?.file));
  Object.values(p?.sprite_meta ?? {}).forEach((m: any) => { add(m?.base); add(m?.parent); });
  add(p?.background);
  return out;
 };
 const fileToDataUrl = async (id: string) => {
  const res = await fetch(fileUrl(id));
  if (!res.ok) throw new Error('images.no_picture');
  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
 };
 const dataUrlToBlob = (dataUrl: string) => {
  const [head, b64] = String(dataUrl).split(',');
  if (!head || !b64) throw new Error('chars.sprites_profile_import_bad');
  const mime = head.match(/data:([^;]+)/)?.[1] || 'application/octet-stream';
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
 };
 const remapProfileIds = (value: any, map: Record<string, string>): any => {
  if (typeof value === 'string') return map[value] ?? value;
  if (Array.isArray(value)) return value.map(v => remapProfileIds(v, map));
  if (value && typeof value === 'object') {
    const out: any = {};
    for (const k of Object.keys(value)) out[k] = remapProfileIds(value[k], map);
    return out;
  }
  return value;
 };
 const exportProfile = async (id: string) => {
  const data = dataRef.current ?? {};
  const list = Array.isArray(data.sprite_profiles) ? data.sprite_profiles : [];
  let p = list.find((x: any) => x.id === id);
  if (!p) return;
  if (id === profileId) p = { ...p, ...profileSnapshot(data) };
  const ids = collectProfileFileIds(p);
  const files: Record<string, string> = {};
  for (const fid of ids) {
    try { files[fid] = await fileToDataUrl(fid); } catch { /* missing files stay as old ids */ }
  }
  const safe = (s: string) => String(s || 'profile').replace(/[^A-Za-z0-9_-]+/g, '_');
  downloadJson({ kind: 'vesper-sprite-profile', version: 1, character: rec.name, profile: p, files }, `${safe(rec.name)}-${safe(p.name)}.sprite-profile.json`);
  onNotice(t('chars.sprites_profile_export_done'));
 };
 const importProfile = async (file: File) => {
  const payload = JSON.parse(await file.text());
  if (payload?.kind !== 'vesper-sprite-profile' || !payload?.profile) throw new Error('chars.sprites_profile_import_bad');
  const map: Record<string, string> = {};
  for (const [oldId, dataUrl] of Object.entries(payload.files ?? {})) {
    map[oldId] = await uploadPicture(dataUrlToBlob(String(dataUrl)));
  }
  const prof = remapProfileIds(payload.profile, map);
  prof.id = String(Date.now());
  prof.name = `${prof.name || t('chars.sprites_profile')} ${t('chars.sprites_profile_imported')}`;
  prof.created_at = Date.now();
  const data = dataRef.current ?? {};
  const list = Array.isArray(data.sprite_profiles) ? data.sprite_profiles : [];
  await save({ sprite_profiles: [...list, prof] });
  await loadProfile(prof.id);
  onNotice(t('chars.sprites_profile_imported_toast', { name: prof.name }));
 };


 return (
 <Stack gap={3}>
 <TypographyMuted>{t('chars.sprites_about')}</TypographyMuted>
 <DropZone accept="image/*,.zip" label={t('chars.sprites_drop')} hint={t('chars.sprites_hint')} browseLabel={t('chars.gallery_browse')}
 onFiles={files => { fromFiles(files).catch(fail); }} onReject={() => onNotice(t('chars.sprites_only'))} />
 <Row gap={2} wrap w="fill" minW={0}>
 {isChub && (
 <Button size="sm" variant="primary" icon="refresh" disabled={busy} loading={syncing} onClick={syncFromChub}>
 {syncing? t('chars.sprites_syncing') : t('chars.sprites_sync_chub')}
 </Button>
 )}
 {chubPath(rec.data.source_url?? '') &&!isChub && (
 <Button size="sm" variant="outline" icon="download" disabled={busy} onClick={() => chubSprites(rec.data.source_url).then(r => bring(r.sprites?? [], r.backdrop), fail)}>{t('chars.sprites_from_chub')}</Button>
 )}
 {isChub && <Badge variant="secondary">Chub AI · {chubPath(chubUrl)}</Badge>}
 <Badge variant="outline">{t('chars.sprites_n', { n: Object.keys(expressions).length })}</Badge>
 <Spacer />
 {Object.keys(expressions).length > 0 && <Button size="sm" variant="ghost" icon="trash" disabled={busy} onClick={() => save({ expressions: null })}>{t('chars.sprites_clear')}</Button>}
 </Row>
 {isChub && (
 <TypographyMuted>{t('chars.sprites_sync_help', { url: chubUrl })}</TypographyMuted>
 )}
 <Row gap={2} wrap>
 {Object.keys(outfits).length > 0 && (
  <NativeSelect value={outfit} aria-label={t('chars.sprites_outfit')} title={t('chars.sprites_outfit')} disabled={Boolean(making)} onChange={(e: any) => { setOutfit(e.currentTarget.value); setPreview(null); setCandidates(null); }}>
   <option value="">{t('chars.sprites_outfit_own')}</option>
   {Object.keys(outfits).map(n => <option key={n} value={n}>{outfits[n].nsfw ? '🔞 ' : ''}{n}</option>)}
  </NativeSelect>
 )}
 <NativeSelect value={fresh ? 'body' : picked ? `pic:${picked}` : 'portrait'} aria-label={t('chars.sprites_from')} title={t('chars.sprites_from')} disabled={Boolean(making) || Boolean(outfit)}
  onChange={(e: any) => { const v: string = e.currentTarget.value; setFresh(v === 'body'); setPicked(v.startsWith('pic:') ? v.slice(4) : null); setPreview(null); }}>
  <option value="portrait">{t('chars.sprites_from_portrait')}</option>
  <option value="body">{t('chars.sprites_from_body')}</option>
  {(rec.data.gallery ?? []).filter(f => f !== rec.avatar).slice(-30).map((f, i) => <option key={f} value={`pic:${f}`}>{t('chars.sprites_from_gallery', { n: i + 1 })}</option>)}
 </NativeSelect>
 {picked && <SimpleImage src={fileUrl(picked)} alt="" aspect="3/4" fit="cover" size={40} className="vesper-sprite-base" />}
 {Object.keys(baseVariations).length > 0 && (
  <NativeSelect value={baseVariation} aria-label={t('chars.sprites_base_variation')} title={t('chars.sprites_base_variation')} disabled={Boolean(making) || Boolean(outfit)}
   onChange={(e: any) => { const v = e.currentTarget.value; setBaseVariation(v); setPreview(null); persistSpriteSettings({ base_variation: v }).catch(fail); }}>
   <option value="">{t('chars.sprites_base_original')}</option>
   {(Object.entries(baseVariations) as [string, any][]).map(([k, v]) => <option key={k} value={k}>{v.label || k}</option>)}
  </NativeSelect>
 )}
 <Button size='sm' variant='ghost' icon='image' disabled={!baseOf()} title={t('chars.sprites_reference_help')} onClick={() => setReferenceView(true)}>{t('chars.sprites_reference')}</Button>
 <Button size="sm" variant="outline" icon="wand" disabled={busy || Boolean(making) || Boolean(outfit) || !baseOf()} title={t('chars.base_edit_help')} onClick={() => { openBaseEdit().catch(fail); }}>{t('chars.base_edit')}</Button>
 <NativeSelect value={String(variations)} aria-label={t('chars.sprites_variations')} title={t('chars.sprites_variations')} disabled={Boolean(making)} onChange={(e: any) => setVariations(Number(e.currentTarget.value))}>
  {[1, 2, 3].map(n => <option key={n} value={n}>{t('chars.sprites_per_emotion', { n })}</option>)}
 </NativeSelect>
 {(() => {
  const waiting = queue.some(q => q.id === rec.id && (q.outfit ?? '') === outfit);
  return <Button size="sm" variant={waiting ? 'outline' : 'ghost'} icon="clock" disabled={Boolean(making)} title={t('chars.sprites_queue_help')}
   onClick={() => (waiting ? dequeue({ id: rec.id, outfit }) : enqueue({ id: rec.id, name: rec.name, variations, outfit: outfit || undefined, at: Date.now() }))}>🌙 {waiting ? t('chars.sprites_queued') : t('chars.sprites_queue')}</Button>;
 })()}
 <Button size="sm" variant="ghost" icon="eye" disabled={busy || Boolean(making) || Boolean(batch)} title={t('chars.sprites_preview_help')} onClick={() => { makePreview().catch(fail); }}>{t('chars.sprites_preview')}</Button>
 <Button size="sm" variant="outline" icon="sparkles" disabled={busy || Boolean(making) || Boolean(batch)} onClick={() => { makeExpressions().catch(fail); }}>{preview?.length ? t('chars.sprites_make_rest') : t('chars.sprites_make')}</Button>
 <Button size="sm" variant="outline" icon="eraser" disabled={busy || Boolean(making) || Boolean(batch) || !Object.keys(expressions).length} title={t('chars.sprites_matte_all_help')} onClick={() => { matteAll().catch(fail); }}>{t('chars.sprites_matte_all')}</Button>
 <Button size="sm" variant="outline" icon="refresh" disabled={busy || Boolean(making) || Boolean(batch) || !baseOf()} title={t('chars.sprites_regen_all_help')} onClick={() => { regenerateAll().catch(fail); }}>{t('chars.sprites_regen_all')}</Button>
 <Button size='sm' variant='outline' icon='wand' disabled={busy || Boolean(making) || Boolean(batch) || !Object.keys(expressions).length} title={t('chars.sprites_apply_set_help')} onClick={() => { openSetEdit().catch(fail); }}>{t('chars.sprites_apply_set')}</Button>
 <Button size='sm' variant='ghost' icon='package' disabled={busy || !Object.keys(expressions).length} title={t('chars.sprites_export_help')} onClick={() => { exportPack().catch(fail); }}>{t('chars.sprites_export')}</Button>
 {making && <Badge variant="secondary">{making.step === 'looks' ? t('chars.sprites_looks_step') : t('chars.sprites_making', { done: making.done, total: making.total })}</Badge>}
 {batch && <Badge variant='secondary'>{batch.kind === 'matte' ? t('chars.sprites_batch_matting', { done: batch.done, total: batch.total, current: batch.current }) : t('chars.sprites_batch_editing', { done: batch.done, total: batch.total, current: batch.current })}</Badge>}
 {making && <Button size="sm" variant="danger" icon="stop" loading={stopping} title={t('pics.stop_generation')} onClick={stop}>{stopping ? t('chars.sprites_stopping') : t('pics.stop_generation')}</Button>}
 <Button size="sm" variant="outline" icon="brush" disabled={busy || Boolean(making)} onClick={() => { makeScene().catch(fail); }}>{t('chars.scene_make')}</Button>
 <Button size="sm" variant="ghost" icon="user" disabled={!Object.keys(expressions).length} onClick={() => { asPiAvatar(); }}>{t('chars.sprites_as_pi')}</Button>
 </Row>
 <Field orientation="vertical">
  <FieldLabel>{t('chars.sprites_set_prompt')}</FieldLabel>
  <Textarea rows={3} value={setPrompt} aria-label={t('chars.sprites_set_prompt')} placeholder={t('chars.sprites_set_prompt_help')} onInput={(e: Event) => setSetPrompt((e.currentTarget as HTMLTextAreaElement).value)} onBlur={() => persistSpriteSettings().catch(fail)} />
  <Row gap={2} wrap align="center">
   <NativeSelect value={applySetPromptTo} aria-label={t('chars.sprites_apply_prompt')} title={t('chars.sprites_apply_prompt')} disabled={busy || Boolean(making)} onChange={(e: any) => { const v = e.currentTarget.value as any; setApplySetPromptTo(v); persistSpriteSettings({ apply_set_prompt_to: v }).catch(fail); }}>
    <option value="base">{t('chars.sprites_apply_base')}</option>
    <option value="expressions">{t('chars.sprites_apply_expressions')}</option>
    <option value="both">{t('chars.sprites_apply_both')}</option>
   </NativeSelect>
   <Button size="sm" variant="outline" disabled={busy || Boolean(making)} onClick={() => { saveSetPrompt().catch(fail); }}>{t('chars.sprites_save_set')}</Button>
   <TypographyMuted>{t('chars.sprites_set_prompt_help')}</TypographyMuted>
  </Row>
  <Row gap={2} wrap align="center">
   <NativeSelect value="" aria-label={t('chars.sprites_preset')} title={t('chars.sprites_preset')} disabled={busy || Boolean(making)} onChange={(e: any) => { const v: string = e.currentTarget.value; e.currentTarget.value = ''; if (!v) return; const id = v.slice(8); const p = BUILTIN_SPRITE_PRESETS.find((x: any) => x.id === id); if (p) applyPresetPrompt(p.prompt); }}>
    <option value="">{t('chars.sprites_preset')}</option>
    {BUILTIN_SPRITE_PRESETS.map((p: any) => <option key={p.id} value={`builtin:${p.id}`}>{t(`chars.sprites_preset_${p.id}`)}</option>)}
   </NativeSelect>
   <Button size="sm" variant="ghost" disabled={busy || Boolean(making) || !setPrompt.trim()} onClick={() => { savePreset().catch(fail); }}>{t('chars.sprites_preset_save')}</Button>
  </Row>
  {presets.length > 0 && (
   <Row gap={1} wrap align="center">
    <TypographyMuted>{t('chars.sprites_preset_saved')}</TypographyMuted>
    {(presets as any[]).map((p: any) => (
     <Row key={p.name} gap={0}>
      <Button size="xs" variant="outline" onClick={() => applyPresetPrompt(p.prompt)}>{p.name}</Button>
      <Button size="xs" variant="ghost" title={t('chars.sprites_preset_delete')} onClick={() => { deletePreset(p.name).catch(fail); }}>✕</Button>
     </Row>
    ))}
   </Row>
  )}
 </Field>
 {hasAudit && (
  <Stack gap={2} className="vesper-sprite-audit">
   <TypographyMuted>{t('chars.sprites_audit')}</TypographyMuted>
   <Row gap={2} wrap>
    {missingLabels.length > 0 && <Badge variant="outline">{t('chars.sprites_audit_missing', { n: missingLabels.length })}</Badge>}
    {nonTransparent.length > 0 && <Badge variant="outline">{t('chars.sprites_audit_not_transparent', { n: nonTransparent.length })}</Badge>}
    {oldBase.length > 0 && <Badge variant="outline">{t('chars.sprites_audit_old_base', { n: oldBase.length })}</Badge>}
    {pendingCandidates > 0 && <Badge variant="outline">{t('chars.sprites_audit_candidates', { n: pendingCandidates })}</Badge>}
   </Row>
   <Row gap={2} wrap>
    {missingLabels.length > 0 && <Button size="sm" variant="outline" icon="sparkles" disabled={busy || Boolean(making) || !currentBase} onClick={() => { makeExpressions().catch(fail); }}>{t('chars.sprites_complete_missing')}</Button>}
    {nonTransparent.length > 0 && <Button size="sm" variant="outline" icon="eraser" disabled={busy || Boolean(making) || Boolean(batch)} onClick={() => { matteAll().catch(fail); }}>{t('chars.sprites_matte_all')}</Button>}
    {oldBase.length > 0 && <Button size="sm" variant="outline" icon="refresh" disabled={busy || Boolean(making) || !currentBase} onClick={() => { regenerateAll().catch(fail); }}>{t('chars.sprites_regen_all')}</Button>}
   </Row>
  </Stack>
 )}
 {preview && (
  <Row gap={2} wrap align="end" className="vesper-sprite-preview">
   {preview.map(p => (
    <Stack key={p.key} gap={1} align="center">
     <SimpleImage src={fileUrl(p.file)} alt={p.key} aspect="3/4" fit="contain" className="vesper-sprite-thumb" />
     <TypographyMuted className="vesper-sprite-label">{baseLabel(p.key)}</TypographyMuted>
    </Stack>
   ))}
   {!making && <Button size="sm" variant="ghost" icon="refresh" onClick={() => { makePreview().catch(fail); }}>{t('chars.sprites_preview_again')}</Button>}
   {!making && <Button size="sm" variant="ghost" onClick={() => setPreview(null)}>{t('common.cancel')}</Button>}
  </Row>
 )}
 {packs.length > 1 && (
 <Row gap={1} wrap>
 <TypographyMuted>{t('chars.sprites_packs')}</TypographyMuted>
 {packs.map((p, i) => <Button key={p.name + i} size="sm" variant="outline" disabled={busy} onClick={() => usePack(i)}>{p.name} · {p.emotions.length}</Button>)}
 </Row>
 )}
 {site && (
 <Stack gap={2}>
 <Row gap={2}>
 <Button size="sm" variant="ghost" icon="image" onClick={openGallery}>{t('chars.chub_gallery', { site })}</Button>
 {gallery && <TypographyMuted>{gallery.length ? t('chars.chub_gallery_n', { n: gallery.length }) : t('chars.chub_gallery_none')}</TypographyMuted>}
 </Row>
 {gallery && gallery.length > 0 && (
 <Grid min="110px" gap={2}>
 {gallery.map(g => (
 <Stack key={g.url} gap={1} align="center">
 <SimpleImage src={`/api/ai-chat/fetch?url=${encodeURIComponent(g.url)}`} alt={g.name} aspect="3/4" fit="contain" className="vesper-sprite-thumb" />
 <NativeSelect value="" aria-label={t('chars.chub_use_as')} onChange={(e: any) => { const as = e.currentTarget.value; e.currentTarget.value = ''; if (as) useAs(g.url, as).catch(fail); }}>
 <option value="">{t('chars.chub_use_as')}</option>
 <option value="#scene">{t('chars.scene')}</option>
 <option value="#gallery">{t('chars.tab_gallery')}</option>
 <optgroup label={t('chars.tab_sprites')}>{labels.map(l => <option key={l} value={l}>{l}{expressions[l] ? ' ✓' : ''}</option>)}</optgroup>
 </NativeSelect>
 </Stack>
 ))}
 </Grid>
 )}
 </Stack>
 )}
 <Field orientation='vertical'>
  <FieldLabel>{t('chars.sprites_negative_prompt')}</FieldLabel>
  <Textarea rows={2} value={negativePrompt} aria-label={t('chars.sprites_negative_prompt')} placeholder={t('chars.sprites_negative_prompt_help')} onInput={(e: Event) => setNegativePrompt((e.currentTarget as HTMLTextAreaElement).value)} onBlur={() => persistSpriteSettings().catch(fail)} />
  <FieldDescription>{t('chars.sprites_negative_prompt_help')}</FieldDescription>
 </Field>
 <Field orientation='vertical'>
  <FieldLabel>{t('chars.sprites_profiles')}</FieldLabel>
  <Row gap={1} wrap align='center' className='vesper-sprite-profile-strip'>
   {(profiles as any[]).map((p: any) => {
    const active = p.id === profileId;
    const isDefault = String((rec.data as any).sprite_settings?.default_profile ?? '') === p.id;
    const thumb = profileThumb(p);
    if (renamingProfile === p.id) {
     return (
      <Row key={p.id} gap={1} align='center' className={['vesper-sprite-profile-chip', 'is-active'].filter(Boolean).join(' ')}>
       <Input value={renameValue} aria-label={t('chars.sprites_profile_rename')} onInput={(e: Event) => setRenameValue((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e: any) => { if (e.key === 'Enter') { e.preventDefault(); commitRenameProfile().catch(fail); } if (e.key === 'Escape') setRenamingProfile(null); }} />
       <Button size='xs' variant='ghost' icon='check' title={t('chars.sprites_profile_update')} onClick={() => { commitRenameProfile().catch(fail); }} />
       <Button size='xs' variant='ghost' icon='close' title={t('common.cancel')} onClick={() => setRenamingProfile(null)} />
      </Row>
     );
    }
    return (
     <button key={p.id} type='button' class={['vesper-sprite-profile-chip', active && 'is-active'].filter(Boolean).join(' ')} title={`${p.name} · ${Object.keys(p.expressions ?? {}).length}`} onClick={() => { if (!active) loadProfile(p.id).catch(fail); }} onDoubleClick={() => startRenameProfile(p.id)}>
      {thumb ? <img src={fileUrl(thumb)} alt='' /> : <span class='vesper-sprite-profile-placeholder'>?</span>}
      <span class='vesper-sprite-profile-name'>{isDefault ? '★ ' : ''}{p.name}</span>
      <span class='vesper-sprite-profile-count'>{Object.keys(p.expressions ?? {}).length}</span>
     </button>
    );
   })}
  </Row>
  <Row gap={2} wrap align='center'>
   <Input value={profileName} placeholder={t('chars.sprites_profile_name')} aria-label={t('chars.sprites_profile_name')} onInput={(e: Event) => setProfileName((e.currentTarget as HTMLInputElement).value)} />
   <Button size='sm' variant='outline' icon='save' disabled={busy || Boolean(making)} title={profileId && !profileName.trim() ? t('chars.sprites_profile_update_help') : t('chars.sprites_profiles_help')} onClick={() => { saveProfile().catch(fail); }}>{profileId && !profileName.trim() ? t('chars.sprites_profile_update') : t('chars.sprites_profile_save')}</Button>
   <Button size='sm' variant='ghost' icon='plus' disabled={busy || Boolean(making)} title={t('chars.sprites_profile_new_help')} onClick={() => { saveProfileWithName(profileName.trim() || `${t('chars.sprites_profile')} ${(profiles as any[]).length + 1}`).catch(fail); }}>{t('chars.sprites_profile_new')}</Button>
   {profileId && <Button size='sm' variant='ghost' disabled={busy || Boolean(making)} title={t('chars.sprites_profile_duplicate')} onClick={() => { duplicateProfile(profileId).catch(fail); }}>{t('chars.sprites_profile_duplicate')}</Button>}
   {profileId && <Button size='sm' variant='ghost' icon='package' disabled={busy || Boolean(making)} title={t('chars.sprites_profile_export')} onClick={() => { exportProfile(profileId).catch(fail); }}>{t('chars.sprites_profile_export')}</Button>}
   <Button size='sm' variant='ghost' disabled={busy || Boolean(making)} title={t('chars.sprites_profile_import')} onClick={() => profilePicker.current?.click()}>{t('chars.sprites_profile_import')}</Button>
   {profileId && <Button size='sm' variant={String((rec.data as any).sprite_settings?.default_profile ?? '') === profileId ? 'primary' : 'ghost'} icon='star' disabled={busy || Boolean(making)} title={t('chars.sprites_profile_default')} onClick={() => { setDefaultProfile(profileId).catch(fail); }}>{t('chars.sprites_profile_default')}</Button>}
   {profileId && <Button size='sm' variant='ghost' disabled={busy || Boolean(making)} title={t('chars.sprites_profile_rename')} onClick={() => startRenameProfile(profileId)}>{t('chars.sprites_profile_rename')}</Button>}
   {profileId && <Button size='sm' variant='ghost' icon='trash' disabled={busy || Boolean(making)} onClick={() => { deleteProfile(profileId).catch(fail); }}>{t('chars.sprites_profile_delete')}</Button>}
   <TypographyMuted>{t('chars.sprites_profiles_help')}</TypographyMuted>
  </Row>
  <FieldDescription>{t('chars.sprites_profile_strip_help')}</FieldDescription>
  <input ref={profilePicker} type='file' accept='application/json,.json' hidden onChange={(e: any) => { const f: File | undefined = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) importProfile(f).catch(fail); }} />
 </Field>
 <Field orientation="vertical">
 <FieldLabel>{t('chars.sprites_try')}</FieldLabel>
 <Row gap={2} align="start">
 <Stack gap={1} grow>
 <Input value={line} placeholder={t('chars.sprites_try_hint')} aria-label={t('chars.sprites_try')} onInput={(e: Event) => setLine((e.currentTarget as HTMLInputElement).value)} />
 {tried && <FieldDescription>{t('chars.sprites_tried', { emotion: tried.emotion })}</FieldDescription>}
 </Stack>
 {tried?.id && <SimpleImage src={fileUrl(tried.id)} alt={tried.emotion} aspect="3/4" fit="contain" expandable={false} className="vesper-sprite-thumb" />}
 </Row>
 </Field>
 <Grid min="110px" gap={2}>
 {labels.map(label => {
 const id = expressions[label];
 return (
 <Stack key={label} gap={1} align="center" className={['vesper-sprite-cell', making?.current === label ? 'is-drawing' : '', matting === label ? 'is-matting' : ''].filter(Boolean).join(' ')}>
 {id? <button type="button" class="vesper-sprite-thumb-button" title={baseLabel(label)} onClick={() => { const idx = spriteItems.findIndex((it: any) => it.id === label); const opened = spriteItems[idx]; setViewerIndex(idx >= 0 ? idx : 0); if (opened) ensureViewerEditor(opened); setViewerOpen(true); }}><SimpleImage src={fileUrl(id)} alt={label} aspect="3/4" fit="contain" expandable={false} className="vesper-sprite-thumb" /></button>
 : <Button variant="outline" className="vesper-sprite-empty" title={t('chars.sprite_add', { emotion: label })} onClick={() => { setTarget(label); picker.current?.click(); }}>+</Button>}
 <TypographyMuted className="vesper-sprite-label">{label}</TypographyMuted>
 {id && (
 <ButtonGroup variant="toolbar" ariaLabel={t('chars.tab_sprites')} className="vesper-sprite-actions">
 <Button iconOnly size="xs" variant="ghost" icon="refresh" title={t('chars.sprite_replace')} onClick={() => { setTarget(label); picker.current?.click(); }} />
 <Button iconOnly size="xs" variant="ghost" icon="wand" disabled={busy || Boolean(making)} title={t('chars.sprite_edit_help')} onClick={() => { openSpriteEdit(label, id).catch(fail); }} />
 <Button iconOnly size="xs" variant="ghost" icon="eraser" disabled={busy || Boolean(making)} title={t('chars.sprite_matte_help')} onClick={() => { matteOne(label, id).catch(fail); }} />
 <Button iconOnly size="xs" variant="ghost" icon="sparkles" disabled={busy || Boolean(making)} title={t('chars.sprite_regenerate_transparent')} onClick={() => { regenerateOne(label, id).catch(fail); }} />
 {baseOf() && <Button iconOnly size="xs" variant="ghost" icon="shuffle" disabled={Boolean(making)} title={t('chars.sprite_more')} onClick={() => { moreOf(label).catch(fail); }} />}
 <Button iconOnly size='xs' variant='ghost' icon='image' title={t('chars.sprite_vn_preview')} onClick={() => { openVnPreview(label, id); }} />
 <Button iconOnly size="xs" variant="ghost" icon="eye" title={t('chars.sprite_view_prompt')} onClick={() => { viewPrompt(label, id); }} />
 <ButtonGroupSeparator />
 <Button iconOnly size="xs" variant="ghost" icon="trash" title={t('chars.sprite_remove')} onClick={() => save({ expressions: without(label) })} />
 </ButtonGroup>
 )}
 {candidates?.key === label && (
  <Row gap={1} justify="center" wrap className="vesper-sprite-candidates">
   {candidates.files.map(f => (
    <Stack key={f} gap={1} align="center" className="vesper-sprite-candidate-cell">
     <button type="button" class="vesper-sprite-candidate" title={t('chars.sprite_pick')} onClick={() => { acceptCandidate(label, f).catch(fail); }}>
      <img src={fileUrl(f)} alt={label} />
     </button>
     <Row gap={0} justify="center">
      {id ? <Button size="xs" variant="ghost" title={t('chars.sprite_compare')} onClick={() => setCompare({ label, current: id, candidate: f })}>👁</Button> : null}
      <Button size="xs" variant="ghost" title={t('chars.sprite_favorite')} onClick={() => { favoriteCandidate(label, f).catch(fail); }}>★</Button>
      <Button size="xs" variant="ghost" title={t('chars.sprite_reject')} onClick={() => rejectCandidate(label, f)}>✕</Button>
     </Row>
    </Stack>
   ))}
  </Row>
 )}
 {(((spriteFavorites[label] ?? []) as string[]).length > 0) && (
  <Row gap={1} justify="center" wrap className="vesper-sprite-favorites">
   {((spriteFavorites[label] ?? []) as string[]).map((f: string) => (
    <button key={f} type="button" class="vesper-sprite-candidate" title={t('chars.sprite_use_favorite')} onClick={() => { acceptCandidate(label, f).catch(fail); }}>
     <img src={fileUrl(f)} alt={label} />
    </button>
   ))}
  </Row>
 )}
 </Stack>
 );
 })}
 <Stack gap={1} align="center">
 {rec.data.background? <SimpleImage src={fileUrl(rec.data.background)} alt={t('chars.scene')} aspect="3/4" fit="cover" className="vesper-sprite-thumb" />
 : <Button variant="outline" className="vesper-sprite-empty" title={t('chars.scene_add')} onClick={() => { setTarget(''); picker.current?.click(); }}>+</Button>}
 <Row gap={0}>
 <TypographyMuted>{t('chars.scene')}</TypographyMuted>
 {rec.data.background && <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.sprite_remove')} onClick={() => save({ background: null })} />}
 </Row>
 </Stack>
 </Grid>
 {viewerOpen && spriteItems.length > 0 && (() => {
   const safeIndex = Math.max(0, Math.min(viewerIndex, spriteItems.length - 1));
   const item = spriteItems[safeIndex];
   const file = item?.meta?.file;
   const annotations = item ? (viewerAnnotations[item.id] ?? []) : [];
   return (
     <ImageViewer
       open
       onOpenChange={(o: boolean) => { setViewerOpen(o); if (!o) { setViewerEditorOpen(false); setCompare(null); } }}
       items={spriteItems}
       index={safeIndex}
       onIndexChange={(i: number) => { setViewerIndex(i); setCompare(null); const next = spriteItems[i]; if (next) ensureViewerEditor(next); }}
       checker={true}
       status={viewerMaskBusy || busy || making ? 'drawing-image' : undefined}
       statusText={viewerMaskBusy ? t('chars.sprite_edit_go') : making ? `${t('pics.drawing')} · ${making.current}` : busy ? t('pics.drawing') : undefined}
       progress={making && making.total ? Math.round((making.done / making.total) * 100) : undefined}
       onTools={item ? () => { ensureViewerEditor(item); setViewerEditorOpen(o => !o); } : undefined}
       toolsActive={viewerEditorOpen}
       toolsTitle={t('scratchpad.drawing_sketch')}
       annotations={annotations}
       onAnnotationsChange={(strokes: any[]) => { if (item) setViewerAnnotations((prev: any) => ({ ...prev, [item.id]: strokes })); }}
       drawLayer={(ctx: any) => <SpriteDrawLayer ctx={ctx} />}
       side={viewerEditorOpen && item ? (
         <Stack gap={2} style={{ minWidth: 360, maxWidth: 520 }}>
           <Textarea rows={2} value={viewerMaskPrompt} placeholder={t('chars.sprite_edit_prompt')} aria-label={t('chars.sprite_edit_prompt')} onInput={(e: Event) => setViewerMaskPrompt((e.currentTarget as HTMLTextAreaElement).value)} />
           <Row gap={1} wrap>
             <Button size='sm' variant='primary' icon='wand' disabled={viewerMaskBusy || busy || Boolean(making) || !file} onClick={() => { applyViewerMask(item).catch(fail); }}>{t('chars.sprite_edit_go')}</Button>
             <Button size='sm' variant='ghost' icon='close' onClick={() => setViewerEditorOpen(false)}>{t('common.cancel')}</Button>
           </Row>
           <DrawingBlock data={viewerEditorData[item.id] ?? { mode: 'sketch' }} onChange={(d: any) => setViewerEditorData(prev => ({ ...prev, [item.id]: d }))} />
           {candidates && candidates.key === item.id && candidates.files.length > 0 && (
             <Stack gap={1}>
               <TypographyMuted>{t('chars.sprites_audit_candidates', { n: candidates.files.length })}</TypographyMuted>
               <Row gap={1} wrap>
                 {candidates.files.map((f: string) => (
                   <Stack key={f} gap={1} align='center' className='vesper-sprite-candidate-cell'>
                     <button type='button' className='vesper-sprite-candidate' title={t('chars.sprite_pick')} onClick={() => { acceptCandidate(item.id, f).catch(fail); }}>
                       <img src={fileUrl(f)} alt={item.id} />
                     </button>
                     <Row gap={0} justify='center'>
                       {file ? <Button size='xs' variant='ghost' title={t('chars.sprite_compare')} onClick={() => setCompare({ label: item.id, current: file, candidate: f })}>👁</Button> : null}
                       <Button size='xs' variant='ghost' title={t('chars.sprite_favorite')} onClick={() => { favoriteCandidate(item.id, f).catch(fail); }}>★</Button>
                       <Button size='xs' variant='ghost' title={t('chars.sprite_reject')} onClick={() => rejectCandidate(item.id, f)}>✕</Button>
                     </Row>
                   </Stack>
                 ))}
               </Row>
             </Stack>
           )}
         </Stack>
       ) : undefined}
       actions={item && file ? (
         <Row gap={1} wrap>
           <Button size='sm' variant='ghost' icon='refresh' title={t('chars.sprite_replace')} onClick={() => { setTarget(item.id); picker.current?.click(); }} />
           <Button size='sm' variant='ghost' icon='wand' disabled={busy || Boolean(making)} title={t('chars.sprite_edit_help')} onClick={() => { openSpriteEdit(item.id, file).catch(fail); }} />
           <Button size='sm' variant='ghost' icon='eraser' disabled={busy || Boolean(making)} title={t('chars.sprite_matte_help')} onClick={() => { matteOne(item.id, file).catch(fail); }} />
           <Button size='sm' variant='ghost' icon='sparkles' disabled={busy || Boolean(making)} title={t('chars.sprite_regenerate_transparent')} onClick={() => { regenerateOne(item.id, file).catch(fail); }} />
           {baseOf() && <Button size='sm' variant='ghost' icon='shuffle' disabled={Boolean(making)} title={t('chars.sprite_more')} onClick={() => { moreOf(item.id).catch(fail); }} />}
           <Button size='sm' variant='ghost' icon='eye' title={t('chars.sprite_view_prompt')} onClick={() => { viewPrompt(item.id, file); }} />
         </Row>
       ) : undefined}
     />
   );
 })()}

 {compare && (
   <Dialog open onOpenChange={(o: boolean) => { if (!o) setCompare(null); }}>
     <DialogContent className='vesper-sprite-compare'>
       <DialogHeader><DialogTitle>{compare.label}</DialogTitle></DialogHeader>
       <Row gap={3} align='start' className='vesper-sprite-compare-row'>
         <Stack gap={1} className='vesper-sprite-compare-pane'>
           <TypographyMuted>{t('chars.sprite_compare_current')}</TypographyMuted>
           <SimpleImage src={fileUrl(compare.current)} alt={t('chars.sprite_compare_current')} aspect='3/4' fit='contain' className='vesper-sprite-compare-image' />
         </Stack>
         <Stack gap={1} className='vesper-sprite-compare-pane'>
           <TypographyMuted>{t('chars.sprite_compare_candidate')}</TypographyMuted>
           <SimpleImage src={fileUrl(compare.candidate)} alt={t('chars.sprite_compare_candidate')} aspect='3/4' fit='contain' className='vesper-sprite-compare-image' />
         </Stack>
       </Row>
       <Row gap={1} justify='end'>
         <Button variant='ghost' onClick={() => setCompare(null)}>{t('common.close')}</Button>
       </Row>
     </DialogContent>
   </Dialog>
 )}

 {spriteEdit && (
  <Dialog open onOpenChange={(o: boolean) => { if (!o) setSpriteEdit(null); }}>
   <DialogContent>
    <DialogHeader><DialogTitle>{t('chars.sprite_edit_title', { emotion: baseLabel(spriteEdit.label) })}</DialogTitle><DialogDescription>{t('chars.sprite_edit_help')}</DialogDescription></DialogHeader>
    <Stack gap={3}>
     <Field orientation="vertical"><FieldLabel>{t('chars.sprite_edit_prompt')}</FieldLabel><Textarea rows={5} value={editPrompt} aria-label={t('chars.sprite_edit_prompt')} onInput={(e: Event) => setEditPrompt((e.currentTarget as HTMLTextAreaElement).value)} /></Field>
     <Row gap={2} align="start">
      <Switch checked={editTransparent} disabled={!editTransparentAvailable} onCheckedChange={(v: boolean) => setEditTransparent(v)} aria-label={t('chars.sprite_edit_transparent')} />
      <Stack gap={1}>
       <FieldLabel>{t('chars.sprite_edit_transparent')}</FieldLabel>
       <FieldDescription>{t('chars.sprite_edit_transparent_help')}</FieldDescription>
      </Stack>
     </Row>
     <Field orientation='vertical'>
      <FieldLabel>{t('chars.sprite_seed')}</FieldLabel>
      <Row gap={2} align='center'>
       <Input type='number' value={editSeed === '' ? '' : String(editSeed)} aria-label={t('chars.sprite_seed')} onInput={(e: Event) => { const v = (e.currentTarget as HTMLInputElement).value; const n = Number(v); setEditSeed(v === '' || !Number.isFinite(n) ? '' : n); }} />
       <Button size='sm' variant='ghost' icon='shuffle' title={t('chars.sprite_seed_reroll')} onClick={() => setEditSeed(Math.floor(Math.random() * 1_000_000_000))} />
       <Switch checked={editSeedLocked} onCheckedChange={(v: boolean) => setEditSeedLocked(v)} aria-label={t('chars.sprite_seed_lock')} />
       <TypographyMuted>{t('chars.sprite_seed_help')}</TypographyMuted>
      </Row>
     </Field>
     <TypographyMuted>{t('chars.sprite_edit_comfy_help')}</TypographyMuted>
    </Stack>
    <DialogFooter>
     <Button variant="ghost" onClick={() => setSpriteEdit(null)}>{t('common.cancel')}</Button>
     <Button variant="primary" icon="wand" disabled={!editPrompt.trim() || busy || Boolean(making)} onClick={() => { applySpriteEdit().catch(fail); }}>{t('chars.sprite_edit_go')}</Button>
    </DialogFooter>
   </DialogContent>
  </Dialog>
 )}
 {baseEdit && (
  <Dialog open onOpenChange={(o: boolean) => { if (!o) setBaseEdit(null); }}>
   <DialogContent>
    <DialogHeader><DialogTitle>{t('chars.base_edit')}</DialogTitle><DialogDescription>{t('chars.base_edit_help')}</DialogDescription></DialogHeader>
    <Stack gap={3}>
     <Field orientation="vertical"><FieldLabel>{t('chars.base_edit_prompt')}</FieldLabel><Textarea rows={5} value={baseEdit.prompt} aria-label={t('chars.base_edit_prompt')} onInput={(e: Event) => setBaseEdit(b => (b ? { ...b, prompt: (e.currentTarget as HTMLTextAreaElement).value } : b))} /></Field>
     <Row gap={2} align="start">
      <Switch checked={baseEdit.transparent} disabled={!editTransparentAvailable} onCheckedChange={(v: boolean) => setBaseEdit(b => (b ? { ...b, transparent: v } : b))} aria-label={t('chars.sprite_edit_transparent')} />
      <Stack gap={1}><FieldLabel>{t('chars.sprite_edit_transparent')}</FieldLabel><FieldDescription>{t('chars.base_edit_transparent_help')}</FieldDescription></Stack>
     </Row>
     <TypographyMuted>{t('chars.base_edit_comfy_help')}</TypographyMuted>
    </Stack>
    <DialogFooter>
     <Button variant="ghost" onClick={() => setBaseEdit(null)}>{t('common.cancel')}</Button>
     <Button variant="primary" icon="wand" disabled={!baseEdit.prompt.trim() || busy || Boolean(making)} onClick={() => { applyBaseEdit().catch(fail); }}>{t('chars.base_edit_go')}</Button>
    </DialogFooter>
   </DialogContent>
  </Dialog>
 )}
 {setEdit && (
  <Dialog open onOpenChange={(o: boolean) => { if (!o) setSetEdit(null); }}>
   <DialogContent>
    <DialogHeader><DialogTitle>{t('chars.sprites_apply_set')}</DialogTitle><DialogDescription>{t('chars.sprites_apply_set_help')}</DialogDescription></DialogHeader>
    <Stack gap={3}>
     <Field orientation='vertical'><FieldLabel>{t('chars.sprites_apply_set_prompt')}</FieldLabel><Textarea rows={5} value={setEdit.prompt} aria-label={t('chars.sprites_apply_set_prompt')} onInput={(e: Event) => setSetEdit(b => (b ? { ...b, prompt: (e.currentTarget as HTMLTextAreaElement).value } : b))} /></Field>
     <Row gap={2} align='start'>
      <Switch checked={setEdit.transparent} disabled={!editTransparentAvailable} onCheckedChange={(v: boolean) => setSetEdit(b => (b ? { ...b, transparent: v } : b))} aria-label={t('chars.sprite_edit_transparent')} />
      <Stack gap={1}><FieldLabel>{t('chars.sprite_edit_transparent')}</FieldLabel><FieldDescription>{t('chars.base_edit_transparent_help')}</FieldDescription></Stack>
     </Row>
     <TypographyMuted>{t('chars.sprite_edit_comfy_help')}</TypographyMuted>
    </Stack>
    <DialogFooter>
     <Button variant='ghost' onClick={() => setSetEdit(null)}>{t('common.cancel')}</Button>
     <Button variant='primary' icon='wand' disabled={!setEdit.prompt.trim() || busy || Boolean(making) || Boolean(batch)} onClick={() => { applyToSet().catch(fail); }}>{t('chars.sprites_apply_set_go')}</Button>
    </DialogFooter>
   </DialogContent>
  </Dialog>
 )}
 {vnPreview && (
  <Dialog open onOpenChange={(o: boolean) => { if (!o) setVnPreview(null); }}>
   <DialogContent>
    <DialogHeader><DialogTitle>{t('chars.vn_preview_title', { emotion: baseLabel(vnPreview.label) })}</DialogTitle><DialogDescription>{t('chars.vn_preview_help')}</DialogDescription></DialogHeader>
    <Stack gap={2}>
     <div class='vesper-sprite-vn-stage' style={rec.data.background ? { backgroundImage: `url(${fileUrl(rec.data.background)})` } : undefined}>
      <img src={fileUrl(vnPreview.file)} alt={vnPreview.label} class='vesper-sprite-vn-sprite' />
      <div class='vesper-sprite-vn-text'>{vnPreview.line}</div>
     </div>
     <Input value={vnPreview.line} aria-label={t('chars.vn_preview_line')} onInput={(e: Event) => setVnPreview(v => (v ? { ...v, line: (e.currentTarget as HTMLInputElement).value } : v))} />
    </Stack>
    <DialogFooter>
     <Button variant='ghost' onClick={() => setVnPreview(null)}>{t('common.close')}</Button>
    </DialogFooter>
   </DialogContent>
  </Dialog>
 )}
 {referenceView && (
  <Dialog open onOpenChange={(o: boolean) => { if (!o) setReferenceView(false); }}>
   <DialogContent>
    <DialogHeader><DialogTitle>{t('chars.sprites_reference')}</DialogTitle><DialogDescription>{t('chars.sprites_reference_dialog_help')}</DialogDescription></DialogHeader>
    <Stack gap={3}>
     {currentBase ? <img src={fileUrl(currentBase)} alt={t('chars.sprites_reference')} class='vesper-sprite-reference-img' /> : <TypographyMuted>{t('chars.sprites_need_avatar')}</TypographyMuted>}
     <Row gap={1} wrap className='vesper-sprite-variation-strip'>
      <button type='button' class={['vesper-sprite-candidate', !baseVariation && 'is-active'].filter(Boolean).join(' ')} title={t('chars.sprites_base_original')} onClick={() => { selectBaseVariation('').catch(fail); setReferenceView(false); }}>
       {rec.avatar ? <img src={fileUrl(rec.avatar)} alt={t('chars.sprites_base_original')} /> : <span>{t('chars.sprites_base_original')}</span>}
      </button>
      {(Object.entries(baseVariations) as [string, any][]).map(([k, v]) => (
       <button key={k} type='button' class={['vesper-sprite-candidate', baseVariation === k && 'is-active'].filter(Boolean).join(' ')} title={v.label || k} onClick={() => { selectBaseVariation(k).catch(fail); setReferenceView(false); }}>
        <img src={fileUrl(v.file)} alt={v.label || k} />
       </button>
      ))}
     </Row>
     <Row gap={2} wrap>
      <Button size='sm' variant='outline' icon='wand' disabled={busy || Boolean(making) || Boolean(outfit) || !currentBase} title={t('chars.base_edit_help')} onClick={() => { setReferenceView(false); openBaseEdit().catch(fail); }}>{t('chars.base_edit')}</Button>
      <Button size='sm' variant='ghost' icon='save' disabled={busy || Boolean(making)} onClick={() => { saveProfileWithName(profileName).catch(fail); }}>{t('chars.sprites_profile_save')}</Button>
     </Row>
    </Stack>
    <DialogFooter>
     <Button variant='ghost' onClick={() => setReferenceView(false)}>{t('common.close')}</Button>
    </DialogFooter>
   </DialogContent>
  </Dialog>
 )}
 {promptView && (
  <Dialog open onOpenChange={(o: boolean) => { if (!o) setPromptView(null); }}>
   <DialogContent>
    <DialogHeader><DialogTitle>{t('chars.prompt_view_title', { emotion: baseLabel(promptView.title) })}</DialogTitle><DialogDescription>{t('chars.prompt_view_help')}</DialogDescription></DialogHeader>
    <Textarea rows={14} value={promptView.text} readOnly aria-label={t('chars.prompt_view_title', { emotion: baseLabel(promptView.title) })} onInput={() => {}} />
    <DialogFooter>
     <Button variant="ghost" onClick={() => setPromptView(null)}>{t('common.close')}</Button>
     <Button variant="primary" onClick={() => { copyPrompt().catch(fail); }}>{t('chars.prompt_copy')}</Button>
    </DialogFooter>
   </DialogContent>
  </Dialog>
 )}
 <input ref={picker} type="file" accept="image/*" hidden onChange={(e: any) => {
 const f: File | undefined = e.currentTarget.files?.[0];
 e.currentTarget.value = '';
 if (!f || target === null) return;
 uploadPicture(f).then(id => save(target? { expressions: {...expressions, [target]: id } } : { background: id }), fail);
 }} />
 </Stack>
 );
}
