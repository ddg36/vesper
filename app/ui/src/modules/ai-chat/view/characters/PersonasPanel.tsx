// The person's personas: who they are in a character chat ({{user}}): a
// name, a title (only for them), a picture, a description the model reads
// (in the prompt, around the Author's Note, at a depth, or not at all), and
// its connections: the characters and groups it is locked to. One is the
// default. A chat takes its own lock, else its character's, else the default.
import { useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { errorText, t } from '../../../../i18n';
import { download } from '../../scripts/characters/porting.ts';
import { uploadPicture, type Library, type PersonaData, type Rec } from '../../scripts/characters/useLibrary.ts';
import { CropDialog, LongField, Portrait, useSaved } from './parts.tsx';

const POSITIONS = ['in_prompt', 'top_an', 'bottom_an', 'at_depth', 'none'] as const;
const ROLES = ['system', 'user', 'assistant'] as const;

/** Lock / unlock a persona to a character or group; with one persona per character, the others let go of it. */
export async function linkPersona(lib: Library, id: string, target: string, on: boolean) {
  const others = on && !lib.settings?.persona_multi ? lib.personas.filter(p => p.id !== id && p.data.links?.includes(target)) : [];
  await Promise.all(others.map(p => lib.save('persona', p.id, { data: { links: p.data.links!.filter(x => x !== target) } })));
  const p = lib.personas.find(x => x.id === id);
  if (p) await lib.save('persona', id, { data: { links: on ? [...new Set([...(p.data.links ?? []), target])] : (p.data.links ?? []).filter(x => x !== target) } });
}

function PersonaCard({ lib, rec, onNotice }: { lib: Library; rec: Rec<PersonaData>; onNotice: (text: string) => void }) {
  const fail = (e: any) => onNotice(errorText(e?.code ?? String(e)));
  const [name, setName, flush] = useSaved(rec.name, (v: string) => v.trim() && lib.save('persona', rec.id, { name: v.trim() }).catch(fail));
  const [title, setTitle, flushTitle] = useSaved(rec.data.title ?? '', (v: string) => lib.save('persona', rec.id, { data: { title: v.trim() || null } }).catch(fail));
  const [cropping, setCropping] = useState<Blob | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const save = (data: Partial<PersonaData>) => lib.save('persona', rec.id, { data }).catch(fail);
  const at = rec.data.position ?? 'in_prompt';
  const links = rec.data.links ?? [];
  const target = (id: string) => lib.byId('character', id) ?? lib.byId('group', id);
  return (
    <Card size="sm" favorite={rec.favorite}>
      <CardHeader>
        <Row gap={2}>
          <Button variant="ghost" className="vesper-char-portrait-button" title={t('chars.avatar_change')} onClick={() => picker.current?.click()}>
            <Portrait name={rec.name} avatar={rec.avatar} size="lg" shape="circle" />
          </Button>
          <input ref={picker} type="file" accept="image/*" hidden onChange={(e: any) => { setCropping(e.currentTarget.files?.[0] ?? null); e.currentTarget.value = ''; }} />
          <Stack gap={1} grow>
            <Input value={name} aria-label={t('chars.persona_name')} onInput={(e: Event) => setName((e.currentTarget as HTMLInputElement).value)} onBlur={flush} />
            <Input size="sm" value={title} placeholder={t('chars.persona_title')} aria-label={t('chars.persona_title')} onInput={(e: Event) => setTitle((e.currentTarget as HTMLInputElement).value)} onBlur={flushTitle} />
            <Row gap={1}>
              {rec.favorite ? <Badge variant="default">{t('chars.persona_default')}</Badge>
                : <Button size="xs" variant="ghost" icon="star" onClick={() => lib.save('persona', rec.id, { favorite: true }).catch(fail)}>{t('chars.persona_make_default')}</Button>}
              {rec.uses > 0 && <Badge variant="outline">{t('chars.chats_n', { n: rec.uses })}</Badge>}
              <Spacer />
              <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.delete')} onClick={() => lib.remove('persona', rec.id).catch(fail)} />
            </Row>
          </Stack>
        </Row>
      </CardHeader>
      <CardContent>
        <Stack gap={2}>
          <LongField label={t('chars.persona_description')} help={t('chars.persona_description_help')} value={rec.data.description ?? ''} rows={3} onSave={v => save({ description: v })} />
          <Row gap={2} wrap>
            <Field orientation="vertical">
              <FieldLabel>{t('chars.persona_position')}</FieldLabel>
              <NativeSelect value={at} aria-label={t('chars.persona_position')} onChange={(e: any) => save({ position: e.currentTarget.value })}>
                {POSITIONS.map(p => <option key={p} value={p}>{t(`chars.persona_at_${p}`)}</option>)}
              </NativeSelect>
            </Field>
            {at === 'at_depth' && (
              <>
                <Field orientation="vertical">
                  <FieldLabel>{t('chars.depth')}</FieldLabel>
                  <Input type="number" size="sm" min={0} max={999} value={rec.data.depth ?? 2} aria-label={t('chars.depth')} onChange={(e: any) => save({ depth: Math.max(0, Math.min(999, Number(e.currentTarget.value) || 0)) })} />
                </Field>
                <Field orientation="vertical">
                  <FieldLabel>{t('chars.role')}</FieldLabel>
                  <NativeSelect value={rec.data.role ?? 'system'} aria-label={t('chars.role')} onChange={(e: any) => save({ role: e.currentTarget.value })}>
                    {ROLES.map(r => <option key={r} value={r}>{t(`chars.role_${r}`)}</option>)}
                  </NativeSelect>
                </Field>
              </>
            )}
          </Row>
          <Field orientation="vertical">
            <FieldLabel>{t('chars.persona_links')}</FieldLabel>
            <Row gap={1} wrap>
              {links.map(id => {
                const r = target(id);
                return r ? (
                  <Badge key={id} variant="outline" title={t('chars.persona_unlink', { name: r.name })} onClick={() => linkPersona(lib, rec.id, id, false).catch(fail)}>
                    <Portrait name={r.name} avatar={r.avatar} size="xs" shape="circle" /> {r.name} ×
                  </Badge>
                ) : null;
              })}
              <NativeSelect value="" aria-label={t('chars.persona_link')} onChange={(e: any) => { const id = e.currentTarget.value; e.currentTarget.value = ''; if (id) linkPersona(lib, rec.id, id, true).catch(fail); }}>
                <option value="">{t('chars.persona_link')}</option>
                <optgroup label={t('chars.characters')}>{(lib.characters ?? []).filter(c => !links.includes(c.id)).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
                <optgroup label={t('chars.groups')}>{lib.groups.filter(g => !links.includes(g.id)).map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</optgroup>
              </NativeSelect>
            </Row>
          </Field>
        </Stack>
      </CardContent>
      <CropDialog file={cropping} onClose={() => setCropping(null)} onDone={png => { setCropping(null); uploadPicture(png).then(id => lib.save('persona', rec.id, { avatar: id }), fail); }} />
    </Card>
  );
}

interface Backup { personas: { name: string; favorite: boolean; data: PersonaData }[] }

export function PersonasPanel({ lib, onNotice }: { lib: Library; onNotice: (text: string) => void }) {
  const fail = (e: any) => onNotice(errorText(e?.code ?? String(e)));
  const restoreRef = useRef<HTMLInputElement>(null);
  const s = lib.settings;
  // Names, descriptions, connections; not pictures (as SillyTavern's): for this vesper, not for sharing.
  const backup = () => download(new Blob([JSON.stringify({ personas: lib.personas.map(p => ({ name: p.name, favorite: p.favorite, data: p.data })) } satisfies Backup, null, 2)], { type: 'application/json' }), 'personas.json');
  const restore = async (file: File) => {
    const { personas } = JSON.parse(await file.text()) as Backup;
    if (!Array.isArray(personas)) throw { code: 'persona.backup_bad' };
    for (const p of personas) {
      const same = lib.personas.find(x => x.name === p.name);
      if (same) await lib.save('persona', same.id, { favorite: p.favorite || undefined, data: p.data as Record<string, unknown> });
      else await lib.create('persona', { name: p.name, favorite: p.favorite, data: p.data });
    }
    onNotice(t('chars.persona_restored', { n: personas.length }));
  };
  return (
    <Stack gap={3}>
      <Row gap={2} wrap>
        <Stack gap={0}>
          <CardTitle>{t('chars.personas')}</CardTitle>
          <CardDescription>{t('chars.personas_about')}</CardDescription>
        </Stack>
        <Spacer />
        <Button size="sm" variant="ghost" icon="download" disabled={!lib.personas.length} onClick={backup}>{t('chars.persona_backup')}</Button>
        <Button size="sm" variant="ghost" icon="upload" onClick={() => restoreRef.current?.click()}>{t('chars.persona_restore')}</Button>
        <input ref={restoreRef} type="file" accept=".json,application/json" hidden onChange={(e: any) => {
          const f = e.currentTarget.files?.[0];
          e.currentTarget.value = '';
          if (f) restore(f).catch(fail);
        }} />
        <Button size="sm" variant="primary" icon="plus" onClick={() => lib.create('persona', { name: t('chars.persona_new_name'), favorite: !lib.personas.length }).catch(fail)}>{t('chars.persona_new')}</Button>
      </Row>
      {s && (
        <Row gap={4} wrap>
          <Field orientation="horizontal">
            <Switch checked={s.persona_multi} onCheckedChange={(on: boolean) => lib.setSettings({ persona_multi: on }).catch(fail)} id="persona-multi" />
            <Stack gap={0}><FieldLabel htmlFor="persona-multi">{t('chars.persona_multi')}</FieldLabel><FieldDescription>{t('chars.persona_multi_help')}</FieldDescription></Stack>
          </Field>
          <Field orientation="horizontal">
            <Switch checked={s.persona_autolock} onCheckedChange={(on: boolean) => lib.setSettings({ persona_autolock: on }).catch(fail)} id="persona-autolock" />
            <Stack gap={0}><FieldLabel htmlFor="persona-autolock">{t('chars.persona_autolock')}</FieldLabel><FieldDescription>{t('chars.persona_autolock_help')}</FieldDescription></Stack>
          </Field>
        </Row>
      )}
      {!lib.personas.length ? (
        <Empty>
          <EmptyHeader>
            <EmptyMedia icon="user" />
            <EmptyTitle>{t('chars.personas_none')}</EmptyTitle>
            <EmptyDescription>{t('chars.personas_none_help')}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <Grid min="300px" gap={3}>{lib.personas.map(p => <PersonaCard key={p.id} lib={lib} rec={p} onNotice={onNotice} />)}</Grid>
      )}
    </Stack>
  );
}
