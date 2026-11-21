// A group: its members in speaking order (muted ones never speak on their
// own), how replies are drafted (manual, natural, list, pooled), how their
// cards reach the prompt (swap the speaker's, or join them all), auto mode.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { AvatarGroup } from '/ui/components/basics/avatar/Avatar.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Sortable, SortableHandle, SortableItem } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { moved } from '/ui/components/basics/drag-drop/reorder.ts';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '/ui/components/basics/alert-dialog/AlertDialog.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import type { GroupData, Library, Rec } from '../../scripts/characters/useLibrary.ts';
import { LongField, Portrait, ShortField, TagRow, useSaved } from './parts.tsx';

const STRATEGIES = ['manual', 'natural', 'list', 'pooled'] as const;

export function GroupEditor({ lib, rec, onChat, onClose, onPeek, onNotice }: {
  lib: Library; rec: Rec<GroupData>; onChat: (chatId: string) => void; onClose: () => void; onPeek: (characterId: string) => void; onNotice: (text: string) => void;
}) {
  const d = rec.data;
  const members = d.members ?? [];
  const save = (data: Partial<GroupData>) => lib.save('group', rec.id, { data: data as any }).catch(() => {});
  const fail = (e: any) => onNotice(errorText(e?.code ?? String(e)));
  const [name, setName, flushName] = useSaved(rec.name, (v: string) => v.trim() && lib.save('group', rec.id, { name: v.trim() }).catch(() => {}));
  const [adding, setAdding] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const cards = members.map(m => ({ ...m, rec: lib.byId('character', m.id) })).filter(m => m.rec);
  const outside = (lib.characters ?? []).filter(c => !members.some(m => m.id === c.id));
  const joined = (d.card_mode ?? 'swap') !== 'swap';

  return (
    <Stack gap={4} className="vesper-char-editor">
      <Row gap={4} align="start" wrap>
        <AvatarGroup>{cards.slice(0, 4).map(m => <Portrait key={m.id} name={m.rec!.name} avatar={m.rec!.avatar} size="lg" shape="circle" />)}</AvatarGroup>
        <Stack gap={2} grow minW={240}>
          <Input variant="title" value={name} aria-label={t('chars.group_name')} onInput={(e: Event) => setName((e.currentTarget as HTMLInputElement).value)} onBlur={flushName} />
          <Row gap={1} wrap>
            <Badge variant="secondary">{t('chars.members_n', { n: members.length })}</Badge>
            {rec.uses > 0 && <Badge variant="outline">{t('chars.chats_n', { n: rec.uses })}</Badge>}
          </Row>
          <Row gap={1} wrap>
            <Button size="sm" variant="primary" icon="send" disabled={!members.length} onClick={() => lib.startChat('group', rec.id).then(c => onChat(c.id), fail)}>{t('chars.chat')}</Button>
            <Button iconOnly size="sm" variant={rec.favorite ? 'outline' : 'ghost'} icon="star" active={rec.favorite} title={t(rec.favorite ? 'chars.unfavorite' : 'chars.favorite')}
              onClick={() => lib.save('group', rec.id, { favorite: !rec.favorite }).catch(fail)} />
            <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('chars.duplicate')} onClick={() => lib.duplicate('group', rec.id).catch(fail)} />
            <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.delete')} onClick={() => setConfirmDelete(true)} />
            <Spacer />
            <Button iconOnly size="sm" variant="ghost" icon="close" title={t('chars.close')} onClick={onClose} />
          </Row>
          <TagRow tags={lib.tags} own={rec.tags}
            onAdd={tagName => lib.tag(tagName).then(tag => lib.link('add', [tag.id], [], [rec.id])).catch(fail)}
            onRemove={id => lib.link('remove', [id], [], [rec.id]).catch(fail)} />
        </Stack>
      </Row>

      <Stack gap={2}>
        <Row gap={2}>
          <FieldLabel>{t('chars.members')}</FieldLabel>
          <Spacer />
          <NativeSelect value={adding} aria-label={t('chars.member_add')} onChange={(e: any) => {
            const id = e.currentTarget.value;
            setAdding('');
            if (id) save({ members: [{ id, muted: false }, ...members] });
          }}>
            <option value="">{t('chars.member_add')}</option>
            {outside.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </NativeSelect>
        </Row>
        {!members.length && <TypographyMuted>{t('chars.members_none')}</TypographyMuted>}
        <Stack gap={1}>
          <Sortable label={t('chars.members')} onMove={(from, to) => save({ members: moved(cards.map(({ id, muted }) => ({ id, muted })), from, to) })}>
            {cards.map((m, i) => (
              <SortableItem key={m.id} index={i}>
                <Item variant="outline" muted={m.muted}>
                  <SortableHandle index={i} label={t('chars.reorder')} />
                  <Portrait name={m.rec!.name} avatar={m.rec!.avatar} size="sm" shape="circle" />
                  <ItemContent>
                    <ItemTitle>{m.rec!.name}</ItemTitle>
                    <ItemDescription>{t('chars.talkativeness_n', { n: Math.round((m.rec!.data.talkativeness ?? 0.5) * 100) })}{m.muted ? ` · ${t('chars.muted')}` : ''}</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button iconOnly size="sm" variant="ghost" icon={m.muted ? 'volumeOff' : 'volume'} active={m.muted} title={t(m.muted ? 'chars.unmute' : 'chars.mute')}
                      onClick={() => save({ members: members.map(x => (x.id === m.id ? { ...x, muted: !x.muted } : x)) })} />
                    <Button iconOnly size="sm" variant="ghost" icon="eye" title={t('chars.peek')} onClick={() => onPeek(m.id)} />
                    <Button iconOnly size="sm" variant="ghost" icon="close" title={t('chars.member_remove')} onClick={() => save({ members: members.filter(x => x.id !== m.id) })} />
                  </ItemActions>
                </Item>
              </SortableItem>
            ))}
          </Sortable>
        </Stack>
      </Stack>

      <Field orientation="vertical">
        <FieldLabel>{t('chars.strategy')}</FieldLabel>
        <ToggleGroup type="single" value={d.strategy ?? 'natural'} onValueChange={(v: string | null) => v && save({ strategy: v as GroupData['strategy'] })}>
          {STRATEGIES.map(s => <ToggleGroupItem key={s} value={s} title={t(`chars.strategy_${s}_help`)}>{t(`chars.strategy_${s}`)}</ToggleGroupItem>)}
        </ToggleGroup>
        <FieldDescription>{t(`chars.strategy_${d.strategy ?? 'natural'}_help`)}</FieldDescription>
      </Field>

      <Grid min="240px" gap={3}>
        <Field orientation="horizontal">
          <Switch checked={Boolean(d.allow_self)} onCheckedChange={(on: boolean) => save({ allow_self: on })} id={`self-${rec.id}`} />
          <Stack gap={0}><FieldLabel htmlFor={`self-${rec.id}`}>{t('chars.allow_self')}</FieldLabel><FieldDescription>{t('chars.allow_self_help')}</FieldDescription></Stack>
        </Field>
        <Field orientation="horizontal">
          <Switch checked={Boolean(d.minds)} onCheckedChange={(on: boolean) => save({ minds: on })} id={`minds-${rec.id}`} />
          <Stack gap={0}><FieldLabel htmlFor={`minds-${rec.id}`}>🧠 {t('chars.minds')}</FieldLabel><FieldDescription>{t('chars.minds_help')}</FieldDescription></Stack>
        </Field>
        <Field orientation="horizontal">
          <Switch checked={Boolean(d.auto_mode)} onCheckedChange={(on: boolean) => save({ auto_mode: on })} id={`auto-${rec.id}`} />
          <Stack gap={0}><FieldLabel htmlFor={`auto-${rec.id}`}>{t('chars.auto_mode')}</FieldLabel><FieldDescription>{t('chars.auto_mode_help')}</FieldDescription></Stack>
        </Field>
        <Field orientation="vertical">
          <FieldLabel>{t('chars.auto_delay')}</FieldLabel>
          <Input type="number" size="sm" min={1} max={600} value={d.auto_delay ?? 5} aria-label={t('chars.auto_delay')} onChange={(e: any) => save({ auto_delay: Math.max(1, Math.min(600, Number(e.currentTarget.value) || 5)) })} />
        </Field>
      </Grid>

      <Field orientation="vertical">
        <FieldLabel>{t('chars.card_mode')}</FieldLabel>
        <NativeSelect value={d.card_mode ?? 'swap'} aria-label={t('chars.card_mode')} onChange={(e: any) => save({ card_mode: e.currentTarget.value })}>
          {(['swap', 'join_include_muted', 'join_exclude_muted'] as const).map(m => <option key={m} value={m}>{t(`chars.card_mode_${m}`)}</option>)}
        </NativeSelect>
        <FieldDescription>{t(joined ? 'chars.card_mode_join_help' : 'chars.card_mode_swap_help')}</FieldDescription>
      </Field>
      {joined && (
        <Grid min="240px" gap={3}>
          <ShortField label={t('chars.join_prefix')} value={d.join_prefix ?? ''} placeholder="<{{char}}'s <FIELDNAME>>" onSave={v => save({ join_prefix: v })} />
          <ShortField label={t('chars.join_suffix')} value={d.join_suffix ?? ''} placeholder="</{{char}}>" onSave={v => save({ join_suffix: v })} />
        </Grid>
      )}

      <Field orientation="vertical">
        <FieldLabel>{t('chars.lore')}</FieldLabel>
        <NativeSelect value={d.world ?? ''} aria-label={t('chars.lore')} onChange={(e: any) => save({ world: e.currentTarget.value || null } as any)}>
          <option value="">{t('chars.lore_none')}</option>
          {lib.worlds.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </NativeSelect>
      </Field>
      <LongField label={t('chars.group_notes')} help={t('chars.group_notes_help')} value={d.description ?? ''} rows={3} onSave={v => save({ description: v })} />

      {confirmDelete && (
        <AlertDialog open onOpenChange={() => setConfirmDelete(false)}>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>{t('chars.delete_title', { name: rec.name })}</AlertDialogTitle></AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel onClick={() => setConfirmDelete(false)}>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction danger onClick={() => { setConfirmDelete(false); lib.remove('group', rec.id).then(onClose, fail); }}>{t('chars.delete')}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </Stack>
  );
}
