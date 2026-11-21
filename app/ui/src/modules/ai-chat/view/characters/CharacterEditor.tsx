// One character, every field SillyTavern's editor has: the card (description,
// personality, scenario, greetings, examples), the advanced definitions
// (prompt overrides, the character's note, talkativeness, tools, creator's
// metadata), its lorebook, gallery and stats. Every field saves itself.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '/ui/components/basics/alert-dialog/AlertDialog.tsx';
import { DropZone, Sortable, SortableHandle, SortableItem } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { moved } from '/ui/components/basics/drag-drop/reorder.ts';
import { SimpleImage } from '/ui/components/basics/image/Image.tsx';
import { ExpressionsPanel } from './ExpressionsPanel.tsx';
import { OutfitDialog } from './Outfit.tsx';
import { ActivityPanel } from './Activity.tsx';
import { Card, CardContent } from '/ui/components/basics/card/Card.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import { swapSides, type CardData, type Role } from '../../scripts/characters/card.ts';
import { cardTokens } from '../../scripts/characters/filters.ts';
import { exportJson, exportPng, readFile, replace } from '../../scripts/characters/porting.ts';
import { fileUrl, uploadPicture, type Library, type Rec } from '../../scripts/characters/useLibrary.ts';
import { CropDialog, LongField, Portrait, ShortField, TagRow, useSaved } from './parts.tsx';

/** What the model server is told for this character's replies (empty: its own default). */
const SAMPLING = ['temperature', 'top_p', 'top_k', 'min_p', 'repeat_penalty', 'presence_penalty', 'frequency_penalty', 'max_tokens'] as const;

type Stats = { chats: number; runs: number; input_tokens: number; output_tokens: number; cost_usd: number; first_at: number | null; last_at: number | null };

/** The art its pictures get (anime, photo, none) as vesper read it, and why; a click goes to the next
 *  (its tags decide → anime → photo → none → its tags decide). The person's own style words win. */
const ARTS = [null, 'anime', 'photo', 'none'] as const;
function ArtChip({ rec, save }: { rec: Rec<CardData>; save: (data: Partial<Record<keyof CardData, unknown>>) => Promise<unknown> }) {
  const [art, setArt] = useState<{ art: string | null; by: string } | null>(null);
  useEffect(() => { api<{ art: string | null; by: string }>(`/ai-chat/characters/${rec.id}/art`).then(setArt, () => setArt(null)); }, [rec.id, rec.data.art, rec.data.tags?.join()]);
  if (!art) return null;
  const next = ARTS[(ARTS.indexOf((rec.data.art ?? null) as any) + 1) % ARTS.length];
  const label = art.art === 'anime' ? `🎨 ${t('chars.art_anime')}` : art.art === 'photo' ? `📷 ${t('chars.art_photo')}` : `· ${t('chars.art_none')}`;
  return <Badge variant="outline" className="vesper-art-chip" title={t(`chars.art_by_${art.by}`)} onClick={() => { save({ art: next }); }}>{label}</Badge>;
}

export function CharacterEditor({ lib, rec, onChat, onClose, onOpenWorld, onImportTags, onNotice }: {
  lib: Library; rec: Rec<CardData>;
  onChat: (chatId: string) => void; onClose: () => void; onOpenWorld: (id: string) => void;
  onImportTags: (rec: Rec<CardData>) => void; onNotice: (text: string) => void;
}) {
  const d = rec.data;
  const save = (data: Partial<Record<keyof CardData, unknown>>) => lib.save('character', rec.id, { data }).catch(() => {});
  const [name, setName, flushName] = useSaved(rec.name, (v: string) => v.trim() && lib.save('character', rec.id, { name: v.trim() }).catch(() => {}));
  const [tab, setTab] = useState('description');
  const [outfit, setOutfit] = useState(false);
  const [cropping, setCropping] = useState<Blob | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const replacer = useRef<HTMLInputElement>(null);
  const tokens = cardTokens(rec.name, d);
  const fail = (e: any) => onNotice(errorText(e?.code ?? e?.message ?? String(e)));

  useEffect(() => { if (tab === 'stats') api<Stats>(`/ai-chat/characters/${rec.id}/stats`).then(setStats, fail); }, [tab, rec.id]);

  const greetings = d.alternate_greetings ?? [];
  const groupGreetings = d.group_greetings ?? [];
  const gallery = d.gallery ?? [];
  const dp = d.depth_prompt ?? { prompt: '', depth: 4, role: 'system' as Role };
  const setNote = (patch: Partial<typeof dp>) => save({ depth_prompt: { ...dp, ...patch } });

  const greetingList = (key: 'alternate_greetings' | 'group_greetings', list: string[]) => (
    <Stack gap={2}>
      <Sortable label={t(`chars.${key}`)} onMove={(from, to) => save({ [key]: moved(list, from, to) })}>
        {list.map((g, i) => (
          <SortableItem key={`${i}:${list.length}`} index={i}>
            <Row gap={1} align="start">
              <SortableHandle index={i} label={t('chars.reorder')} />
              <Stack gap={0} grow>
                <LongField label={t('chars.greeting_n', { n: i + 2 })} value={g} rows={3} onSave={v => save({ [key]: list.map((x, j) => (j === i ? v : x)) })} />
              </Stack>
              <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.greeting_remove')} onClick={() => save({ [key]: list.filter((_, j) => j !== i) })} />
            </Row>
          </SortableItem>
        ))}
      </Sortable>
      <Row><Button size="sm" variant="outline" icon="plus" onClick={() => save({ [key]: [...list, ''] })}>{t('chars.greeting_add')}</Button></Row>
    </Stack>
  );

  return (
    <Stack gap={4} w="fill" minW={0} className="vesper-char-editor">
      <Row gap={4} align="start" wrap w="fill" minW={0}>
        <Button variant="ghost" className="vesper-char-portrait-button" title={t('chars.avatar_change')} onClick={() => picker.current?.click()}>
          <Portrait name={rec.name} avatar={rec.avatar} size="xl" />
        </Button>
        <input ref={picker} type="file" accept="image/*" hidden onChange={(e: any) => { setCropping(e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }} />
        <Stack gap={2} grow minW={0} w="fill" maxW="full">
          <Row gap={2} w="fill" minW={0}>
            <Input variant="title" w="fill" minW={0} value={name} aria-label={t('chars.name')} onInput={(e: Event) => setName((e.currentTarget as HTMLInputElement).value)} onBlur={flushName} />
          </Row>
          <Row gap={1} wrap w="fill" minW={0}>
            <Badge variant="secondary" title={t('chars.tokens_title')}>{t('chars.tokens_card', { permanent: tokens.permanent, total: tokens.total })}</Badge>
            {rec.uses > 0 && <Badge variant="outline">{t('chars.chats_n', { n: rec.uses })}</Badge>}
            {d.creator && <Badge variant="outline">{t('chars.by', { name: d.creator })}</Badge>}
            {d.character_version && <Badge variant="outline">v{d.character_version}</Badge>}
            <ArtChip rec={rec} save={save} />
          </Row>
 <Row gap={1} wrap w="fill" minW={0} justify="between">
 <Row gap={1} wrap w="fill" minW={0}>
 <Button size="sm" variant="primary" icon="send" onClick={() => lib.startChat('character', rec.id).then(c => onChat(c.id), fail)}>{t('chars.chat')}</Button>
 <Button iconOnly size="sm" variant={rec.favorite? 'outline' : 'ghost'} icon="star" active={rec.favorite} title={t(rec.favorite? 'chars.unfavorite' : 'chars.favorite')}
 onClick={() => lib.save('character', rec.id, { favorite:!rec.favorite }).catch(fail)} />
 <Button size="sm" variant="ghost" icon="wand" disabled={!rec.avatar} title={t('chars.outfit_help')} onClick={() => setOutfit(true)}>{t('chars.outfit')}</Button>
 <DropdownMenu>
 <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon="download" title={t('chars.export')} /></DropdownMenuTrigger>
 <DropdownMenuContent>
 <DropdownMenuItem icon="image" onClick={() => exportPng(lib, rec).catch(fail)}>{t('chars.export_png')}</DropdownMenuItem>
 <DropdownMenuItem icon="braces" onClick={() => exportJson(lib, rec).catch(fail)}>{t('chars.export_json')}</DropdownMenuItem>
 </DropdownMenuContent>
 </DropdownMenu>
 <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('chars.duplicate')} onClick={() => lib.duplicate('character', rec.id).then(c => onNotice(t('chars.duplicated', { name: c.name })), fail)} />
 <DropdownMenu>
 <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon="moreHorizontal" title={t('chars.more')} /></DropdownMenuTrigger>
 <DropdownMenuContent>
 <DropdownMenuItem icon="refresh" onClick={() => replacer.current?.click()}>{t('chars.replace')}</DropdownMenuItem>
 <DropdownMenuItem icon="tag" disabled={!(d.tags?? []).length} onClick={() => onImportTags(rec)}>{t('chars.import_tags')}</DropdownMenuItem>
 <DropdownMenuItem icon="user" onClick={() => lib.create('persona', { name: rec.name, avatar: rec.avatar, data: { description: swapSides(d.description?? '') } }).then(p => onNotice(t('chars.persona_made', { name: p.name })), fail)}>{t('chars.to_persona')}</DropdownMenuItem>
 {d.source_url && <DropdownMenuItem icon="externalLink" onClick={() => window.open(d.source_url, '_blank', 'noopener')}>{t('chars.source_open')}</DropdownMenuItem>}
 <DropdownMenuSeparator />
 <DropdownMenuItem icon="trash" danger onClick={() => setConfirmDelete(true)}>{t('chars.delete')}</DropdownMenuItem>
 </DropdownMenuContent>
 </DropdownMenu>
 </Row>
 <Button iconOnly size="sm" variant="ghost" icon="close" title={t('chars.close')} onClick={onClose} />
 </Row>
 <Row w="fill" minW={0}>
 <TagRow tags={lib.tags} own={rec.tags}
 onAdd={nameOf => lib.tag(nameOf).then(tag => lib.link('add', [tag.id], [rec.id])).catch(fail)}
 onRemove={id => lib.link('remove', [id], [rec.id]).catch(fail)} />
 </Row>
 </Stack>
 </Row>

      <Tabs value={tab} onValueChange={setTab} w="fill" minW={0}>
      <Row scroll w="fill" minW={0}>
        <TabsList variant="underline" size="sm">
          <TabsTrigger value="description" icon="file-text">{t('chars.tab_description')}</TabsTrigger>
          <TabsTrigger value="personality" icon="heart">{t('chars.tab_personality')}</TabsTrigger>
          <TabsTrigger value="scenario" icon="globe">{t('chars.tab_scenario')}</TabsTrigger>
          <TabsTrigger value="greetings" icon="send" count={1 + greetings.length}>{t('chars.tab_greetings')}</TabsTrigger>
          <TabsTrigger value="examples" icon="note">{t('chars.tab_examples')}</TabsTrigger>
          <TabsTrigger value="advanced" icon="settings">{t('chars.tab_advanced')}</TabsTrigger>
          <TabsTrigger value="lore" icon="book">{t('chars.tab_lore')}</TabsTrigger>
          <TabsTrigger value="gallery" icon="image" count={gallery.length || undefined}>{t('chars.tab_gallery')}</TabsTrigger>
          <TabsTrigger value="sprites" icon="sparkles" count={Object.keys(d.expressions ?? {}).length || undefined}>{t('chars.tab_sprites')}</TabsTrigger>
          <TabsTrigger value="stats" icon="chart">{t('chars.tab_stats')}</TabsTrigger>
          <TabsTrigger value="activity" icon="history">{t('chars.tab_activity')}</TabsTrigger>
        </TabsList>
      </Row>
      <Stack w="fill" minW={0} overflow="clip">
        <TabsContent value="description">
          <LongField label={t('chars.description')} help={t('chars.description_help')} value={d.description ?? ''} rows={12} onSave={v => save({ description: v })} />
        </TabsContent>
        <TabsContent value="personality">
          <LongField label={t('chars.personality')} help={t('chars.personality_help')} value={d.personality ?? ''} rows={6} onSave={v => save({ personality: v })} />
        </TabsContent>
        <TabsContent value="scenario">
          <LongField label={t('chars.scenario')} help={t('chars.scenario_help')} value={d.scenario ?? ''} rows={6} onSave={v => save({ scenario: v })} />
        </TabsContent>
        <TabsContent value="greetings">
          <Stack gap={4}>
            <LongField label={t('chars.first_mes')} help={t('chars.first_mes_help')} value={d.first_mes ?? ''} rows={8} onSave={v => save({ first_mes: v })} />
            <Stack gap={1}>
              <FieldLabel>{t('chars.alternate_greetings')}</FieldLabel>
              <TypographyMuted>{t('chars.alternate_greetings_help')}</TypographyMuted>
              {greetingList('alternate_greetings', greetings)}
            </Stack>
            <Stack gap={1}>
              <FieldLabel>{t('chars.group_greetings')}</FieldLabel>
              <TypographyMuted>{t('chars.group_greetings_help')}</TypographyMuted>
              {greetingList('group_greetings', groupGreetings)}
            </Stack>
          </Stack>
        </TabsContent>
        <TabsContent value="examples">
          <LongField label={t('chars.mes_example')} help={t('chars.mes_example_help')} value={d.mes_example ?? ''} rows={14} placeholder={'<START>\n{{user}}: …\n{{char}}: …'} onSave={v => save({ mes_example: v })} />
        </TabsContent>
        <TabsContent value="advanced">
          <Stack gap={4}>
            <Row gap={3} wrap align="start">
              <Stack gap={0} grow minW={0}>
                <LongField label={t('chars.image_positive')} help={t('chars.image_positive_help')} value={d.image_prompt?.positive ?? ''} rows={2} onSave={v => save({ image_prompt: { ...(d.image_prompt ?? {}), positive: v } })} />
              </Stack>
              <Stack gap={0} grow minW={0}>
                <LongField label={t('chars.image_negative')} help={t('chars.image_negative_help')} value={d.image_prompt?.negative ?? ''} rows={2} onSave={v => save({ image_prompt: { ...(d.image_prompt ?? {}), negative: v } })} />
              </Stack>
            </Row>
            {/* Drawn its own way: a checkpoint (Rebecca with Illustrious) and a workflow (a LoRA of hers); a kind's own still wins. */}
            <Row gap={3} wrap align="start" w="fill" minW={0}>
              <Stack gap={0} grow minW={0}>
                <ShortField label={t('chars.image_model')} placeholder={t('chars.image_model_placeholder')} value={d.image_model ?? ''} onSave={v => save({ image_model: v.trim() || null })} />
                <FieldDescription>{t('chars.image_model_help')}</FieldDescription>
              </Stack>
              <Stack gap={0} grow minW={0}>
                <LongField label={t('chars.workflow')} help={t('chars.workflow_help')} value={d.workflow ?? ''} rows={2} onSave={v => save({ workflow: v.trim() || null })} />
              </Stack>
            </Row>
            <Field orientation="horizontal">
              <Switch checked={Boolean(d.tools)} onCheckedChange={(on: boolean) => save({ tools: on })} id={`tools-${rec.id}`} />
              <Stack gap={0}>
                <FieldLabel htmlFor={`tools-${rec.id}`}>{t('chars.tools')}</FieldLabel>
                <FieldDescription>{t('chars.tools_help')}</FieldDescription>
              </Stack>
            </Field>
            {d.tools && (
              <Stack gap={1}>
                <ShortField label={t('chars.tool_names')} placeholder={t('chars.tool_names_placeholder')} value={(d.tool_names ?? []).join(', ')}
                  onSave={v => save({ tool_names: v.split(',').map(n => n.trim()).filter(Boolean) })} />
                <FieldDescription>{t('chars.tool_names_help')}</FieldDescription>
              </Stack>
            )}
            <Field orientation="vertical">
              <FieldLabel>{t('chars.thinking')}</FieldLabel>
              <NativeSelect value={d.thinking ?? ''} aria-label={t('chars.thinking')} onChange={(e: any) => save({ thinking: e.currentTarget.value || null })}>
                <option value="">{t('chars.thinking_default')}</option>
                {['off', 'minimal', 'low', 'medium', 'high'].map(l => <option key={l} value={l}>{l}</option>)}
              </NativeSelect>
              <FieldDescription>{t('chars.thinking_help')}</FieldDescription>
            </Field>
            <LongField label={t('chars.system_prompt')} help={t('chars.system_prompt_help')} value={d.system_prompt ?? ''} rows={4} onSave={v => save({ system_prompt: v })} />
            <LongField label={t('chars.post_history')} help={t('chars.post_history_help')} value={d.post_history_instructions ?? ''} rows={3} onSave={v => save({ post_history_instructions: v })} />
            <Card size="sm">
              <CardContent>
                <Stack gap={2}>
                  <LongField label={t('chars.depth_prompt')} help={t('chars.depth_prompt_help')} value={dp.prompt} rows={3} onSave={v => setNote({ prompt: v })} />
                  <Row gap={3} wrap w="fill" minW={0}>
                    <Field orientation="vertical">
                      <FieldLabel>{t('chars.depth')}</FieldLabel>
                      <Input type="number" size="sm" min={0} max={999} value={dp.depth} aria-label={t('chars.depth')} onChange={(e: any) => setNote({ depth: Math.max(0, Math.min(999, Number(e.currentTarget.value) || 0)) })} />
                    </Field>
                    <Field orientation="vertical">
                      <FieldLabel>{t('chars.role')}</FieldLabel>
                      <NativeSelect value={dp.role} aria-label={t('chars.role')} onChange={(e: any) => setNote({ role: e.currentTarget.value })}>
                        {(['system', 'user', 'assistant'] as const).map(r => <option key={r} value={r}>{t(`chars.role_${r}`)}</option>)}
                      </NativeSelect>
                    </Field>
                  </Row>
                </Stack>
              </CardContent>
            </Card>
            <Field orientation="vertical">
              <Row gap={2} w="fill" minW={0}><FieldLabel>{t('chars.talkativeness')}</FieldLabel><Spacer /><TypographyMuted>{Math.round((d.talkativeness ?? 0.5) * 100)}%</TypographyMuted></Row>
              <Slider value={[d.talkativeness ?? 0.5]} min={0} max={1} step={0.05} label={t('chars.talkativeness')} format={v => `${Math.round(v * 100)}%`} onValueChange={([v]) => save({ talkativeness: v })} />
              <FieldDescription>{t('chars.talkativeness_help')}</FieldDescription>
            </Field>
            <Card size="sm">
              <CardContent>
                <Stack gap={2}>
                  <FieldLabel>{t('chars.sampling')}</FieldLabel>
                  <TypographyMuted>{t('chars.sampling_help')}</TypographyMuted>
                  <Grid min="150px" gap={2}>
                    {SAMPLING.map(key => (
                      <ShortField key={key} type="number" label={t(`chars.sampling_${key}`)} value={d.sampling?.[key] === undefined ? '' : String(d.sampling[key])} placeholder={t('chars.sampling_default')}
                        onSave={v => save({ sampling: { [key]: v.trim() === '' ? null : Number(v) } })} />
                    ))}
                  </Grid>
                </Stack>
              </CardContent>
            </Card>
            <Grid min="200px" gap={3}>
              <ShortField label={t('chars.creator')} value={d.creator ?? ''} onSave={v => save({ creator: v })} />
              <ShortField label={t('chars.version')} value={d.character_version ?? ''} onSave={v => save({ character_version: v })} />
              <ShortField label={t('chars.source')} value={d.source_url ?? ''} placeholder="https://" onSave={v => save({ source_url: v })} />
              <ShortField label={t('chars.embedded_tags')} value={(d.tags ?? []).join(', ')} onSave={v => save({ tags: v.split(',').map(s => s.trim()).filter(Boolean) })} />
            </Grid>
            <LongField label={t('chars.creator_notes')} help={t('chars.creator_notes_help')} value={d.creator_notes ?? ''} rows={3} onSave={v => save({ creator_notes: v })} />
          </Stack>
        </TabsContent>
        <TabsContent value="lore">
          <Stack gap={3}>
            <TypographyMuted>{t('chars.lore_help')}</TypographyMuted>
            <Row gap={2} wrap w="fill" minW={0}>
              <NativeSelect value={d.world ?? ''} aria-label={t('chars.lore')} onChange={(e: any) => save({ world: e.currentTarget.value || null })}>
                <option value="">{t('chars.lore_none')}</option>
                {lib.worlds.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </NativeSelect>
              {d.world && <Button size="sm" variant="outline" icon="book" onClick={() => onOpenWorld(d.world!)}>{t('chars.lore_open')}</Button>}
              <Button size="sm" variant="ghost" icon="plus" onClick={() => lib.create('world', { name: t('chars.lore_of', { name: rec.name }) }).then(w => save({ world: w.id }).then(() => onOpenWorld(w.id)), fail)}>{t('chars.lore_new')}</Button>
            </Row>
          </Stack>
        </TabsContent>
        <TabsContent value="gallery">
          <Stack gap={3}>
            <DropZone accept="image/*" label={t('chars.gallery_drop')} hint={t('chars.gallery_hint')} browseLabel={t('chars.gallery_browse')}
              onFiles={files => Promise.all(files.map(uploadPicture)).then(ids => save({ gallery: [...gallery, ...ids] }), fail)} onReject={() => onNotice(t('chars.gallery_only_images'))} />
            {gallery.length > 0 && (
              <Grid min="120px" gap={2}>
                <Sortable label={t('chars.tab_gallery')} onMove={(from, to) => save({ gallery: moved(gallery, from, to) })}>
                  {gallery.map((id, i) => (
                    <SortableItem key={id} index={i} grab>
                      <Stack gap={1}>
                        <SimpleImage src={fileUrl(id)} alt={`${rec.name} ${i + 1}`} aspect="2/3" />
                        <Row gap={1} justify="center">
                          <Button iconOnly size="sm" variant="ghost" icon="user" title={t('chars.gallery_avatar')} onClick={() => lib.save('character', rec.id, { avatar: id }).catch(fail)} />
                          <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.gallery_remove')} onClick={() => save({ gallery: gallery.filter(x => x !== id) })} />
                        </Row>
                      </Stack>
                    </SortableItem>
                  ))}
                </Sortable>
              </Grid>
            )}
          </Stack>
        </TabsContent>
        <TabsContent value="sprites">
          <ExpressionsPanel lib={lib} rec={rec} onNotice={onNotice} />
        </TabsContent>
        <TabsContent value="activity"><ActivityPanel characterId={rec.id} /></TabsContent>
        <TabsContent value="stats">
          {stats && (
            <Grid min="160px" gap={2}>
              {([
                ['chats', stats.chats], ['runs', stats.runs], ['input', stats.input_tokens.toLocaleString()], ['output', stats.output_tokens.toLocaleString()],
                ['cost', `$${stats.cost_usd.toFixed(4)}`], ['first', stats.first_at ? new Date(stats.first_at).toLocaleDateString() : '—'], ['last', stats.last_at ? new Date(stats.last_at).toLocaleString() : '—'],
              ] as const).map(([k, v]) => (
                <Card key={k} size="sm"><CardContent><TypographyMuted>{t(`chars.stat_${k}`)}</TypographyMuted><strong>{v}</strong></CardContent></Card>
              ))}
            </Grid>
          )}
        </TabsContent>
      </Stack>
      </Tabs>

      <CropDialog file={cropping} onClose={() => setCropping(null)}
        onDone={png => { setCropping(null); uploadPicture(png).then(id => lib.save('character', rec.id, { avatar: id, data: { gallery: [...gallery, id] } }), fail); }} />
      {outfit && <OutfitDialog rec={rec} lib={lib} onClose={() => setOutfit(false)} />}
      {confirmDelete && (
        <AlertDialog open onOpenChange={() => setConfirmDelete(false)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t('chars.delete_title', { name: rec.name })}</AlertDialogTitle>
              <AlertDialogDescription>{t('chars.delete_body')}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction danger onClick={() => { setConfirmDelete(false); lib.remove('character', rec.id).then(onClose, fail); }}>{t('chars.delete')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Stack>
  );
}