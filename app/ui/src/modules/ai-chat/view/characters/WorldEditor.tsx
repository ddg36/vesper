// Lorebooks (World Info): the person's worlds and their entries. An entry
// wakes when its keys show up in the latest messages and puts its content in
// the prompt where it says (before / after the card, around the Author's
// Note or the examples, or at a depth inside the conversation). A world can
// be on in every chat, linked to a character or a group, or to one chat.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Card, CardContent } from '/ui/components/basics/card/Card.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { DropZone, Sortable, SortableHandle, SortableItem } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { moved } from '/ui/components/basics/drag-drop/reorder.ts';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import type { EntryData } from '../../scripts/characters/card.ts';
import { exportWorld, keep, readFile } from '../../scripts/characters/porting.ts';
import type { Entry, Library, World } from '../../scripts/characters/useLibrary.ts';
import { ChipInput, LongField, ShortField, useSaved } from './parts.tsx';

const POSITIONS = ['before_char', 'after_char', 'before_examples', 'after_examples', 'before_an', 'after_an', 'at_depth'] as const;
const LOGICS = ['and_any', 'and_all', 'not_any', 'not_all'] as const;
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function EntryCard({ entry, index, open, onToggle, onSave, onRemove }: {
  entry: Entry; index: number; open: boolean; onToggle: () => void; onSave: (patch: Partial<EntryData>) => void; onRemove: () => void;
}) {
  const e = entry.data;
  const [comment, setComment, flush] = useSaved(e.comment ?? '', (v: string) => onSave({ comment: v }));
  const keys = e.keys ?? [];
  return (
    <SortableItem index={index}>
      <Card size="sm" className={['vesper-lore-entry', e.enabled === false && 'is-off'].filter(Boolean).join(' ')}>
        <Row gap={2}>
          <SortableHandle index={index} label={t('chars.reorder')} />
          <Switch checked={e.enabled !== false} onCheckedChange={(on: boolean) => onSave({ enabled: on })} aria-label={t('chars.entry_enabled')} />
          <Input size="sm" variant="ghost" value={comment} placeholder={keys.slice(0, 3).join(', ') || t('chars.entry_untitled')} aria-label={t('chars.entry_title')}
            onInput={(ev: Event) => setComment((ev.currentTarget as HTMLInputElement).value)} onBlur={flush} />
          <Spacer />
          {e.constant && <Badge variant="blue">{t('chars.entry_constant')}</Badge>}
          {e.position === 'at_depth' && <Badge variant="outline">@{e.depth ?? 4}</Badge>}
          {(e.probability ?? 100) < 100 && <Badge variant="outline">{e.probability}%</Badge>}
          <Button iconOnly size="sm" variant="ghost" icon={open ? 'chevron-up' : 'chevron-down'} title={t(open ? 'chars.entry_fold' : 'chars.entry_open')} onClick={onToggle} />
          <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.entry_remove')} onClick={onRemove} />
        </Row>
        {!open && keys.length > 0 && <Row gap={1} wrap>{keys.slice(0, 8).map(k => <Badge key={k} variant="secondary">{k}</Badge>)}</Row>}
        {open && (
          <CardContent>
            <Stack gap={3}>
              <Field orientation="vertical">
                <FieldLabel>{t('chars.entry_keys')}</FieldLabel>
                <ChipInput values={keys} label={t('chars.entry_keys')} placeholder={t('chars.entry_keys_add')} onChange={v => onSave({ keys: v })} />
                <FieldDescription>{t('chars.entry_keys_help')}</FieldDescription>
              </Field>
              <Grid min="200px" gap={3}>
                <Field orientation="vertical">
                  <FieldLabel>{t('chars.entry_secondary')}</FieldLabel>
                  <ChipInput values={e.secondary_keys ?? []} label={t('chars.entry_secondary')} placeholder={t('chars.entry_keys_add')} onChange={v => onSave({ secondary_keys: v })} />
                </Field>
                <Field orientation="vertical">
                  <FieldLabel>{t('chars.entry_logic')}</FieldLabel>
                  <NativeSelect value={e.logic ?? 'and_any'} aria-label={t('chars.entry_logic')} onChange={(ev: any) => onSave({ logic: ev.currentTarget.value })}>
                    {LOGICS.map(l => <option key={l} value={l}>{t(`chars.logic_${l}`)}</option>)}
                  </NativeSelect>
                </Field>
              </Grid>
              <LongField label={t('chars.entry_content')} value={e.content ?? ''} rows={5} onSave={v => onSave({ content: v })} />
              <Grid min="160px" gap={3}>
                <Field orientation="vertical">
                  <FieldLabel>{t('chars.entry_position')}</FieldLabel>
                  <NativeSelect value={e.position ?? 'after_char'} aria-label={t('chars.entry_position')} onChange={(ev: any) => onSave({ position: ev.currentTarget.value })}>
                    {POSITIONS.map(p => <option key={p} value={p}>{t(`chars.position_${p}`)}</option>)}
                  </NativeSelect>
                </Field>
                {e.position === 'at_depth' && (
                  <>
                    <Field orientation="vertical">
                      <FieldLabel>{t('chars.depth')}</FieldLabel>
                      <Input type="number" size="sm" min={0} max={999} value={e.depth ?? 4} aria-label={t('chars.depth')} onChange={(ev: any) => onSave({ depth: Math.max(0, Math.min(999, Number(ev.currentTarget.value) || 0)) })} />
                    </Field>
                    <Field orientation="vertical">
                      <FieldLabel>{t('chars.role')}</FieldLabel>
                      <NativeSelect value={e.role ?? 'system'} aria-label={t('chars.role')} onChange={(ev: any) => onSave({ role: ev.currentTarget.value })}>
                        {(['system', 'user', 'assistant'] as const).map(r => <option key={r} value={r}>{t(`chars.role_${r}`)}</option>)}
                      </NativeSelect>
                    </Field>
                  </>
                )}
                <Field orientation="vertical">
                  <FieldLabel>{t('chars.entry_order')}</FieldLabel>
                  <Input type="number" size="sm" value={e.order ?? 100} aria-label={t('chars.entry_order')} onChange={(ev: any) => onSave({ order: Math.round(Number(ev.currentTarget.value) || 0) })} />
                </Field>
              </Grid>
              <Field orientation="vertical">
                <Row gap={2}><FieldLabel>{t('chars.entry_probability')}</FieldLabel><Spacer /><TypographyMuted>{e.probability ?? 100}%</TypographyMuted></Row>
                <Slider value={[e.probability ?? 100]} min={0} max={100} step={5} label={t('chars.entry_probability')} format={v => `${v}%`} onValueChange={([v]) => onSave({ probability: v })} />
              </Field>
              <Row gap={4} wrap>
                {([['constant', false], ['case_sensitive', false], ['whole_words', true]] as const).map(([k, fallback]) => (
                  <Field key={k} orientation="horizontal">
                    <Switch checked={(e as any)[k] ?? fallback} onCheckedChange={(on: boolean) => onSave({ [k]: on })} id={`${entry.id}-${k}`} />
                    <FieldLabel htmlFor={`${entry.id}-${k}`}>{t(`chars.entry_${k}`)}</FieldLabel>
                  </Field>
                ))}
              </Row>
            </Stack>
          </CardContent>
        )}
      </Card>
    </SortableItem>
  );
}

export function WorldEditor({ lib, openId, onNotice }: { lib: Library; openId: string | null; onNotice: (text: string) => void }) {
  const [selected, setSelected] = useState<string | null>(openId);
  const [world, setWorld] = useState<World | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const fail = (e: any) => onNotice(errorText(e?.code ?? e?.message ?? String(e)));
  useEffect(() => { if (openId) setSelected(openId); }, [openId]);
  const reloadWorld = () => (selected ? lib.world(selected).then(setWorld, () => setWorld(null)) : Promise.resolve(setWorld(null)));
  useEffect(() => { reloadWorld(); }, [selected, lib.worlds.find(w => w.id === selected)?.updated_at]);
  const rec = lib.worlds.find(w => w.id === selected);
  const entries = world?.entries ?? [];
  const [name, setName, flushName] = useSaved(rec?.name ?? '', (v: string) => rec && v.trim() && lib.save('world', rec.id, { name: v.trim() }).catch(fail));
  const saveWorld = (data: Record<string, unknown>) => rec && lib.save('world', rec.id, { data }).catch(fail);
  const setEntries = (list: Entry[]) => setWorld(w => (w ? { ...w, entries: list } : w));
  const saveEntry = (id: string, patch: Partial<EntryData>) => {
    if (!rec) return;
    setEntries(entries.map(x => (x.id === id ? { ...x, data: { ...x.data, ...patch } } : x)));
    lib.saveEntry(rec.id, id, patch).catch(fail);
  };
  const shown = query.trim() ? entries.filter(x => fold([x.data.comment, ...(x.data.keys ?? []), x.data.content].join(' ')).includes(fold(query.trim()))) : entries;
  const importBook = (files: File[]) => Promise.all(files.map(async f => {
    const read = await readFile(f, f.name);
    const kept = await keep(lib, read);
    return kept.world ?? null;
  })).then(made => { const last = made.filter(Boolean).pop(); if (last) setSelected(last.id); onNotice(t('chars.imported_n', { n: made.filter(Boolean).length })); }, fail);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <Row gap={4} align="start" h="fill" className="vesper-lore">
      <Stack gap={2} w={260} h="fill" overflow="scroll-y" className="vesper-lore-list">
        <Row gap={1}>
          <Button size="sm" variant="primary" icon="plus" onClick={() => lib.create('world', { name: t('chars.lore_new_name') }).then(w => setSelected(w.id), fail)}>{t('chars.lore_new')}</Button>
          <Button iconOnly size="sm" variant="ghost" icon="upload" title={t('chars.lore_import')} onClick={() => inputRef.current?.click()} />
          <input ref={inputRef} type="file" accept=".json,.png,application/json,image/png" multiple hidden onChange={(e: any) => { const f = [...(e.currentTarget.files ?? [])] as File[]; e.currentTarget.value = ''; importBook(f); }} />
        </Row>
        <DropZone variant="overlay" accept=".json,.png,application/json,image/png" onFiles={importBook} label={t('chars.lore_drop')}>
          <ItemGroup label={t('chars.lorebooks')}>
            {lib.worlds.map(w => (
              <Item key={w.id} active={w.id === selected} onClick={() => setSelected(w.id)}>
                <ItemMedia icon="book" />
                <ItemContent>
                  <ItemTitle>{w.name}</ItemTitle>
                  <ItemDescription>{t('chars.entries_n', { n: w.uses })}{w.favorite ? ` · ${t('chars.lore_everywhere_short')}` : ''}</ItemDescription>
                </ItemContent>
              </Item>
            ))}
          </ItemGroup>
          {!lib.worlds.length && <TypographyMuted>{t('chars.lore_none_yet')}</TypographyMuted>}
        </DropZone>
      </Stack>

      <Stack gap={4} grow h="fill" overflow="scroll-y">
        {!rec ? (
          <Empty>
            <EmptyHeader>
              <EmptyMedia icon="book" />
              <EmptyTitle>{t('chars.lore_title')}</EmptyTitle>
              <EmptyDescription>{t('chars.lore_about')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <>
            <Row gap={2} wrap>
              <Input variant="title" value={name} aria-label={t('chars.lore_name')} onInput={(e: Event) => setName((e.currentTarget as HTMLInputElement).value)} onBlur={flushName} />
              <Spacer />
              <Button iconOnly size="sm" variant="ghost" icon="download" title={t('chars.lore_export')} onClick={() => exportWorld(lib, rec.id).catch(fail)} />
              <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('chars.duplicate')} onClick={() => lib.duplicate('world', rec.id).then(w => setSelected(w.id), fail)} />
              <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.delete')} onClick={() => lib.remove('world', rec.id).then(() => setSelected(null), fail)} />
            </Row>
            <Grid min="220px" gap={3}>
              <Field orientation="horizontal">
                <Switch checked={rec.favorite} onCheckedChange={(on: boolean) => lib.save('world', rec.id, { favorite: on }).catch(fail)} id={`everywhere-${rec.id}`} />
                <Stack gap={0}><FieldLabel htmlFor={`everywhere-${rec.id}`}>{t('chars.lore_everywhere')}</FieldLabel><FieldDescription>{t('chars.lore_everywhere_help')}</FieldDescription></Stack>
              </Field>
              <Field orientation="horizontal">
                <Switch checked={Boolean(rec.data.recursive)} onCheckedChange={(on: boolean) => saveWorld({ recursive: on })} id={`recursive-${rec.id}`} />
                <Stack gap={0}><FieldLabel htmlFor={`recursive-${rec.id}`}>{t('chars.lore_recursive')}</FieldLabel><FieldDescription>{t('chars.lore_recursive_help')}</FieldDescription></Stack>
              </Field>
              <ShortField label={t('chars.lore_scan_depth')} type="number" value={String(rec.data.scan_depth ?? 4)} onSave={v => saveWorld({ scan_depth: Math.max(0, Math.min(100, Number(v) || 0)) })} />
              <ShortField label={t('chars.lore_budget')} type="number" value={String(rec.data.budget ?? 8000)} onSave={v => saveWorld({ budget: Math.max(0, Math.min(400000, Number(v) || 0)) })} />
            </Grid>
            <LongField label={t('chars.lore_description')} value={rec.data.description ?? ''} rows={2} onSave={v => saveWorld({ description: v })} />
            <Row gap={2}>
              <Input size="sm" value={query} placeholder={t('chars.entries_search')} aria-label={t('chars.entries_search')} onInput={(e: Event) => setQuery((e.currentTarget as HTMLInputElement).value)} />
              <TypographyMuted>{t('chars.entries_n', { n: entries.length })}</TypographyMuted>
              <Spacer />
              <Button size="sm" variant="outline" icon="plus" onClick={() => lib.addEntries(rec.id, [{ keys: [], content: '', comment: '' }]).then(added => { setEntries([...entries, ...added]); setOpen(s => new Set([...s, ...added.map(a => a.id)])); }, fail)}>{t('chars.entry_add')}</Button>
            </Row>
            <Stack gap={2}>
              <Sortable label={t('chars.entries')} onMove={(from, to) => {
                if (query.trim()) return;
                const list = moved(entries, from, to);
                setEntries(list);
                lib.orderEntries(rec.id, list.map(x => x.id)).catch(fail);
              }}>
                {shown.map((entry, i) => (
                  <EntryCard key={entry.id} entry={entry} index={i} open={open.has(entry.id)}
                    onToggle={() => setOpen(s => { const n = new Set(s); n.has(entry.id) ? n.delete(entry.id) : n.add(entry.id); return n; })}
                    onSave={patch => saveEntry(entry.id, patch)}
                    onRemove={() => { setEntries(entries.filter(x => x.id !== entry.id)); lib.removeEntry(rec.id, entry.id).catch(fail); }} />
                ))}
              </Sortable>
            </Stack>
          </>
        )}
      </Stack>
    </Row>
  );
}
