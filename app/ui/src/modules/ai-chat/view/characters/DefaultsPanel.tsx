// What every character chat starts from: the main prompt ({{original}} is
// Pi's own), what goes after the history, a group's nudge, the Author's Note
// new chats get, what an imported card's tags do, the hotswap bar.
import { useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Card, CardContent, CardDescription, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Grid, Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { errorText, t } from '../../../../i18n';
import { forgetLegacyPersonas, legacyPersonas } from '../../scripts/characters/porting.ts';
import type { Library, Note } from '../../scripts/characters/useLibrary.ts';
import { LongField } from './parts.tsx';

/** Languages offered by name (the model reads the English name); anything else is typed. */
const LANGUAGES = ['Spanish', 'English', 'Portuguese', 'French', 'German', 'Italian', 'Japanese', 'Chinese', 'Korean', 'Russian'];

/** The language replies are in: auto (the one the person writes in), none said, a language, or another one typed.
 *  `inherit`: a chat's own choice, '' = the person's default. */
export function LanguageSelect({ value, onChange, inherit = false }: { value: string; onChange: (v: string) => unknown; inherit?: boolean }) {
  const known = ['', 'auto', 'off', ...LANGUAGES].includes(value);
  const [other, setOther] = useState(!known);
  return (
    <Field orientation="vertical">
      <FieldLabel>{t('chars.language')}</FieldLabel>
      <Row gap={2} wrap>
        <NativeSelect value={other ? 'other' : value} aria-label={t('chars.language')} onChange={(e: any) => {
          const v = e.currentTarget.value;
          setOther(v === 'other');
          if (v !== 'other') onChange(v);
        }}>
          {inherit && <option value="">{t('chars.language_default')}</option>}
          <option value="auto">{t('chars.language_auto')}</option>
          {LANGUAGES.map(l => <option key={l} value={l}>{t(`chars.language_${l.toLowerCase()}`)}</option>)}
          <option value="other">{t('chars.language_other')}</option>
          <option value="off">{t('chars.language_off')}</option>
        </NativeSelect>
        {other && <Input size="sm" value={known ? '' : value} placeholder={t('chars.language_other_placeholder')} aria-label={t('chars.language_other')}
          onChange={(e: any) => { const v = e.currentTarget.value.trim(); if (v) onChange(v); }} />}
      </Row>
      <FieldDescription>{t('chars.language_help')}</FieldDescription>
    </Field>
  );
}

/** The Author's Note's fields (the person's default, or one chat's). */
export function NoteFields({ note, onSave }: { note: Note; onSave: (patch: Partial<Note>) => unknown }) {
  return (
    <Stack gap={2}>
      <LongField label={t('chars.note')} help={t('chars.note_help')} value={note.text} rows={3} placeholder={t('chars.note_placeholder')} onSave={v => onSave({ text: v })} />
      <Grid min="140px" gap={3}>
        <Field orientation="vertical">
          <FieldLabel>{t('chars.note_position')}</FieldLabel>
          <NativeSelect value={note.position} aria-label={t('chars.note_position')} onChange={(e: any) => onSave({ position: e.currentTarget.value })}>
            <option value="in_chat">{t('chars.note_in_chat')}</option>
            <option value="after_scenario">{t('chars.note_after_scenario')}</option>
          </NativeSelect>
        </Field>
        {note.position === 'in_chat' && (
          <Field orientation="vertical">
            <FieldLabel>{t('chars.depth')}</FieldLabel>
            <Input type="number" size="sm" min={0} max={999} value={note.depth} aria-label={t('chars.depth')} onChange={(e: any) => onSave({ depth: Math.max(0, Math.min(999, Number(e.currentTarget.value) || 0)) })} />
          </Field>
        )}
        <Field orientation="vertical">
          <FieldLabel>{t('chars.note_frequency')}</FieldLabel>
          <Input type="number" size="sm" min={0} max={999} value={note.frequency} aria-label={t('chars.note_frequency')} onChange={(e: any) => onSave({ frequency: Math.max(0, Math.min(999, Number(e.currentTarget.value) || 0)) })} />
        </Field>
        <Field orientation="vertical">
          <FieldLabel>{t('chars.role')}</FieldLabel>
          <NativeSelect value={note.role} aria-label={t('chars.role')} onChange={(e: any) => onSave({ role: e.currentTarget.value })}>
            {(['system', 'user', 'assistant'] as const).map(r => <option key={r} value={r}>{t(`chars.role_${r}`)}</option>)}
          </NativeSelect>
        </Field>
      </Grid>
      <FieldDescription>{t('chars.note_frequency_help')}</FieldDescription>
    </Stack>
  );
}

export function DefaultsPanel({ lib, onNotice }: { lib: Library; onNotice: (text: string) => void }) {
  const s = lib.settings;
  const [legacy, setLegacy] = useState(() => legacyPersonas());
  if (!s) return null;
  const fail = (e: any) => onNotice(errorText(e?.code ?? String(e)));
  const set = (patch: Record<string, unknown>) => lib.setSettings(patch).catch(fail);
  const bringLegacy = async () => {
    try {
      for (const p of legacy) await lib.create('character', { name: p.name, favorite: Boolean(p.favorite), data: p.data });
      forgetLegacyPersonas();
      onNotice(t('chars.legacy_done', { n: legacy.length }));
      setLegacy([]);
    } catch (e) { fail(e); }
  };
  return (
    <Stack gap={4} maxW={860}>
      <Card size="sm">
        <CardTitle>{t('chars.defaults_prompts')}</CardTitle>
        <CardDescription>{t('chars.defaults_prompts_help')}</CardDescription>
        <CardContent>
          <Stack gap={3}>
            <LanguageSelect value={s.language} onChange={v => set({ language: v })} />
            <LongField label={t('chars.main_prompt')} help={t('chars.main_prompt_help')} value={s.main_prompt} rows={3} onSave={v => set({ main_prompt: v })} />
            <LongField label={t('chars.post_history')} help={t('chars.post_history_default_help')} value={s.post_history} rows={2} onSave={v => set({ post_history: v })} />
            <LongField label={t('chars.group_nudge')} help={t('chars.group_nudge_help')} value={s.group_nudge} rows={1} onSave={v => set({ group_nudge: v })} />
          </Stack>
        </CardContent>
      </Card>
      <Card size="sm">
        <CardTitle>{t('chars.note_default')}</CardTitle>
        <CardDescription>{t('chars.note_default_help')}</CardDescription>
        <CardContent><NoteFields note={s.note} onSave={patch => set({ note: patch })} /></CardContent>
      </Card>
      <Card size="sm">
        <CardTitle>{t('chars.defaults_list')}</CardTitle>
        <CardContent>
          <Stack gap={3}>
            <Field orientation="vertical">
              <FieldLabel>{t('chars.tags_import')}</FieldLabel>
              <NativeSelect value={s.tags_import} aria-label={t('chars.tags_import')} onChange={(e: any) => set({ tags_import: e.currentTarget.value })}>
                {(['ask', 'all', 'existing', 'none'] as const).map(m => <option key={m} value={m}>{t(`chars.tags_import_${m}`)}</option>)}
              </NativeSelect>
            </Field>
            <Field orientation="horizontal">
              <Switch checked={s.hotswap} onCheckedChange={(on: boolean) => set({ hotswap: on })} id="chars-hotswap" />
              <Stack gap={0}><FieldLabel htmlFor="chars-hotswap">{t('chars.hotswap')}</FieldLabel><FieldDescription>{t('chars.hotswap_help')}</FieldDescription></Stack>
            </Field>
          </Stack>
        </CardContent>
      </Card>
      {legacy.length > 0 && (
        <Card size="sm">
          <CardTitle>{t('chars.legacy_title')}</CardTitle>
          <CardDescription>{t('chars.legacy_help', { n: legacy.length })}</CardDescription>
          <CardContent>
            <Row gap={2}>
              <Button size="sm" variant="primary" icon="download" onClick={bringLegacy}>{t('chars.legacy_bring')}</Button>
              <Button size="sm" variant="ghost" onClick={() => { forgetLegacyPersonas(); setLegacy([]); }}>{t('chars.legacy_forget')}</Button>
            </Row>
          </CardContent>
        </Card>
      )}
    </Stack>
  );
}
