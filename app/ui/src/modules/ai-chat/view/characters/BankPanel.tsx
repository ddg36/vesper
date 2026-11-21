// The Data Bank: documents the model may draw on. Global ones serve every
// chat, a character's serve it (in groups too), a chat's serve that chat.
// Before each turn the latest messages pick the best pieces (crate …/bank.rs).
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { Card, CardContent, CardDescription, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { DropZone } from '/ui/components/basics/drag-drop/DragDrop.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';
import { errorText, t } from '../../../../i18n';
import { BANK_FILES, textOfFile } from '../../scripts/characters/docText.ts';
import type { Library } from '../../scripts/characters/useLibrary.ts';
import { ShortField } from './parts.tsx';

export interface Doc {
  id: string; scope: 'global' | 'character' | 'chat'; character_id: string | null; chat_id: string | null;
  name: string; source: 'notepad' | 'file' | 'web' | 'youtube' | 'search'; source_url: string; enabled: boolean; chars: number; chunks: number; preview: string;
}
type Place = { scope: Doc['scope']; character_id?: string; chat_id?: string };
const ICONS: Record<Doc['source'], string> = { notepad: 'note', file: 'file-text', web: 'globe', youtube: 'play', search: 'search' };
type Adding = 'web' | 'youtube' | 'search' | null;

export function BankPanel({ place, lib, settings = false, onNotice }: { place: Place; lib?: Library; settings?: boolean; onNotice: (text: string) => void }) {
  const [docs, setDocs] = useState<Doc[]>([]);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<Adding>(null);
  const [link, setLink] = useState('');
  const [lang, setLang] = useState('');
  const [combine, setCombine] = useState(true);
  const [count, setCount] = useState(3);
  const [editing, setEditing] = useState<{ id?: string; name: string; text: string } | null>(null);
  const [probe, setProbe] = useState('');
  const [probed, setProbed] = useState<string[] | null>(null);
  const fail = (e: any) => onNotice(errorText(e?.code ?? e?.message ?? String(e)));
  const load = () => api<Doc[]>('/ai-chat/bank').then(setDocs, fail);
  useEffect(() => { load(); return onEvent(e => { if (e.type === 'characters_changed' && e.kind === 'bank') load(); }); }, []);
  const mine = docs.filter(d => d.scope === place.scope && (place.scope !== 'character' || d.character_id === place.character_id) && (place.scope !== 'chat' || d.chat_id === place.chat_id));
  const work = (p: Promise<unknown>) => { setBusy(true); return p.then(load, fail).finally(() => setBusy(false)); };

  const addFiles = (files: File[]) => work(Promise.all(files.map(async f => api('/ai-chat/bank', { ...place, name: f.name, source: 'file', text: await textOfFile(f) }))));
  const addLink = () => {
    const url = link.trim();
    if (!url) return;
    const body = adding === 'search' ? { ...place, query: url, limit: count, combine } : adding === 'youtube' ? { ...place, url, lang } : { ...place, url };
    work(api(`/ai-chat/bank-${adding}`, body).then(() => { setLink(''); setAdding(null); }));
  };
  const saveNote = () => {
    if (!editing || !editing.text.trim()) return;
    const name = editing.name.trim() || t('chars.bank_note_name');
    work((editing.id ? api(`/ai-chat/bank/${editing.id}`, { name, text: editing.text }, 'PATCH') : api('/ai-chat/bank', { ...place, name, source: 'notepad', text: editing.text })).then(() => setEditing(null)));
  };
  const open = (d: Doc) => api<Doc & { text: string }>(`/ai-chat/bank/${d.id}`).then(full => setEditing({ id: d.id, name: full.name, text: full.text }), fail);
  const b = lib?.settings?.bank;
  const setBank = (patch: Record<string, unknown>) => lib?.setSettings({ bank: patch }).catch(fail);

  return (
    <Stack gap={3}>
      <Row gap={1} wrap>
        <Button size="sm" variant="outline" icon="note" onClick={() => setEditing({ name: '', text: '' })}>{t('chars.bank_notepad')}</Button>
        <ToggleGroup type="single" value={adding} onValueChange={(v: Adding) => setAdding(v)}>
          <ToggleGroupItem value="web" icon="globe">{t('chars.bank_web')}</ToggleGroupItem>
          <ToggleGroupItem value="youtube" icon="play">{t('chars.bank_youtube')}</ToggleGroupItem>
          <ToggleGroupItem value="search" icon="search">{t('chars.bank_search')}</ToggleGroupItem>
        </ToggleGroup>
        {busy && <Spinner size={14} label={t('chars.bank_working')} />}
      </Row>
      {adding && (
        <Row as="form" gap={2} wrap onSubmit={(e: Event) => { e.preventDefault(); addLink(); }}>
          <Input value={link} placeholder={t(`chars.bank_${adding}_placeholder`)} aria-label={t(`chars.bank_${adding}`)} onInput={(e: Event) => setLink((e.currentTarget as HTMLInputElement).value)} />
          {adding === 'youtube' && <Input size="sm" value={lang} placeholder={t('chars.bank_lang')} aria-label={t('chars.bank_lang')} onInput={(e: Event) => setLang((e.currentTarget as HTMLInputElement).value)} />}
          {adding === 'search' && (
            <>
              <Input type="number" size="sm" min={1} max={10} value={count} aria-label={t('chars.bank_pages')} onInput={(e: Event) => setCount(Math.max(1, Math.min(10, Number((e.currentTarget as HTMLInputElement).value) || 3)))} />
              <Field orientation="horizontal"><Switch checked={combine} onCheckedChange={setCombine} id="bank-combine" /><FieldLabel htmlFor="bank-combine">{t('chars.bank_combine')}</FieldLabel></Field>
            </>
          )}
          <Button type="submit" size="sm" variant="primary" disabled={busy || !link.trim()}>{t('chars.bank_add')}</Button>
        </Row>
      )}
      <DropZone accept={BANK_FILES} label={t('chars.bank_drop')} hint={t('chars.bank_drop_hint')} browseLabel={t('chars.bank_browse')} onFiles={addFiles} onReject={() => onNotice(t('chars.bank_rejected'))} disabled={busy} />

      {mine.length ? (
        <ItemGroup label={t('chars.bank')}>
          {mine.map(d => (
            <Item key={d.id} variant="outline">
              <ItemMedia icon={ICONS[d.source]} />
              <ItemContent>
                <ItemTitle>{d.name}</ItemTitle>
                <ItemDescription>{t('chars.bank_size', { chars: d.chars.toLocaleString(), chunks: d.chunks })}{d.source_url ? ` · ${d.source_url}` : ''}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Switch checked={d.enabled} aria-label={t('chars.bank_enabled')} onCheckedChange={(on: boolean) => work(api(`/ai-chat/bank/${d.id}`, { enabled: on }, 'PATCH'))} />
                <Button iconOnly size="sm" variant="ghost" icon="edit" title={t('chars.bank_edit')} onClick={() => open(d)} />
                <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.delete')} onClick={() => work(api(`/ai-chat/bank/${d.id}`, undefined, 'DELETE'))} />
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>
      ) : <TypographyMuted>{t('chars.bank_empty')}</TypographyMuted>}

      {settings && b && (
        <Card size="sm">
          <CardTitle>{t('chars.bank_settings')}</CardTitle>
          <CardDescription>{t('chars.bank_settings_help')}</CardDescription>
          <CardContent>
            <Stack gap={3}>
              <Grid min="160px" gap={3}>
                <ShortField label={t('chars.bank_chunk_size')} type="number" value={String(b.chunk_size)} onSave={v => setBank({ chunk_size: Math.max(200, Math.min(20000, Number(v) || 1500)) })} />
                <ShortField label={t('chars.bank_overlap')} type="number" value={String(b.overlap)} onSave={v => setBank({ overlap: Math.max(0, Math.min(50, Number(v) || 0)) })} />
                <ShortField label={t('chars.bank_retrieve')} type="number" value={String(b.retrieve)} onSave={v => setBank({ retrieve: Math.max(0, Math.min(50, Number(v) || 0)) })} />
                <ShortField label={t('chars.bank_query_messages')} type="number" value={String(b.query_messages)} onSave={v => setBank({ query_messages: Math.max(1, Math.min(20, Number(v) || 2)) })} />
                <ShortField label={t('chars.bank_boundary')} value={b.boundary} onSave={v => setBank({ boundary: v })} />
                <Field orientation="vertical">
                  <FieldLabel>{t('chars.bank_position')}</FieldLabel>
                  <NativeSelect value={b.position} aria-label={t('chars.bank_position')} onChange={(e: any) => setBank({ position: e.currentTarget.value })}>
                    <option value="in_prompt">{t('chars.bank_in_prompt')}</option>
                    <option value="in_chat">{t('chars.bank_in_chat')}</option>
                  </NativeSelect>
                </Field>
                {b.position === 'in_chat' && <ShortField label={t('chars.depth')} type="number" value={String(b.depth)} onSave={v => setBank({ depth: Math.max(0, Math.min(999, Number(v) || 0)) })} />}
              </Grid>
              <ShortField label={t('chars.bank_template')} value={b.template} onSave={v => setBank({ template: v })} />
              <FieldDescription>{t('chars.bank_template_help')}</FieldDescription>
              <Row gap={2} wrap>
                <Button size="sm" variant="outline" icon="refresh" onClick={() => work(api('/ai-chat/bank-rechunk', {}).then((r: any) => onNotice(t('chars.bank_rechunked', { n: r.documents }))))}>{t('chars.bank_rechunk')}</Button>
              </Row>
              <Row as="form" gap={2} onSubmit={(e: Event) => { e.preventDefault(); api<string[]>('/ai-chat/bank-query', { text: probe, characters: place.character_id ? [place.character_id] : [], chat_id: place.chat_id ?? '' }).then(setProbed, fail); }}>
                <Input value={probe} placeholder={t('chars.bank_probe')} aria-label={t('chars.bank_probe')} onInput={(e: Event) => setProbe((e.currentTarget as HTMLInputElement).value)} />
                <Button type="submit" size="sm" variant="ghost" icon="search" disabled={!probe.trim()}>{t('chars.bank_probe_go')}</Button>
              </Row>
              {probed && (probed.length ? probed.map((p, i) => <Card key={i} size="sm"><CardContent><TypographyMuted>{p.slice(0, 400)}</TypographyMuted></CardContent></Card>) : <TypographyMuted>{t('chars.bank_probe_none')}</TypographyMuted>)}
            </Stack>
          </CardContent>
        </Card>
      )}

      <Dialog open={!!editing} onOpenChange={(o: boolean) => { if (!o) setEditing(null); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t(editing?.id ? 'chars.bank_edit' : 'chars.bank_notepad')}</DialogTitle></DialogHeader>
          {editing && (
            <Stack gap={2}>
              <Input value={editing.name} placeholder={t('chars.bank_note_name')} aria-label={t('chars.bank_note_name')} onInput={(e: Event) => setEditing({ ...editing, name: (e.currentTarget as HTMLInputElement).value })} />
              <Textarea rows={14} value={editing.text} aria-label={t('chars.bank_note_text')} onInput={(e: Event) => setEditing({ ...editing, text: (e.currentTarget as HTMLTextAreaElement).value })} />
              <Badge variant="secondary">{t('chars.bank_chars', { n: editing.text.length.toLocaleString() })}</Badge>
            </Stack>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)}>{t('common.cancel')}</Button>
            <Spacer />
            <Button variant="primary" disabled={!editing?.text.trim() || busy} onClick={saveNote}>{t('common.save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Stack>
  );
}
