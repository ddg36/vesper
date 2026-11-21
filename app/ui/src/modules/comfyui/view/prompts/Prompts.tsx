import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card, CardContent, CardHeader, CardTitle } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Grid, Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { PromptVoiceTranslate } from '../../../../shared/PromptVoiceTranslate.tsx';
import { PromptField } from '/ui/components/basics/composer/PromptField.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';
import { errorText, t } from '../../../../i18n';
import './prompts.css';
import {
  BUILTIN_PROMPTS, CATEGORIES, WORKFLOWS, draftOf, firstWorkflow, kindFor,
  matchesPrompt, validWorkflow, type Domain, type LibraryPrompt
} from '../../scripts/prompts/library.ts';

const DOMAINS: Domain[] = ['atelier', 'cinema', 'music', 'general'];
const SECTIONS: [string, string[]][] = [
  ['style', ['photorealistic', 'cinematic', 'anime', 'watercolor', 'oil painting', '3D render', 'pixel art']],
  ['lighting', ['golden hour', 'soft light', 'studio lighting', 'neon', 'backlit', 'volumetric light']],
  ['camera', ['close-up', 'wide shot', 'aerial view', 'low angle', '35mm', 'shallow depth of field']],
  ['mood', ['serene', 'dramatic', 'whimsical', 'dark', 'vibrant']],
  ['quality', ['highly detailed', 'sharp focus', 'clean composition']],
];
export function compose(subject: string, chips: string[]) {
  return [subject.trim(), ...chips].filter(Boolean).join(', ');
}
const blank = (domain: Domain = 'atelier') => ({
  title: '', text: '', kind: kindFor(domain), domain, workflow: firstWorkflow(domain),
  category: 'general', negative_text: '', trigger: '', parameters: {} as Record<string, unknown>,
  tags: [] as string[]
});
type Draft = ReturnType<typeof blank>;
const domainName = (domain: Domain) => t('prompts.domain_' + domain);
const workflowName = (workflow: string) => workflow === 'video-inpaint' ? 'Video Inpaint' : workflow.toUpperCase();
const categoryName = (category: string) => t('prompts.category_' + category);
const payload = (p: Draft) => ({
  ...p, title: p.title.trim(), text: p.text.trim(),
  tags: p.tags.map(v => v.trim()).filter(Boolean).slice(0, 20)
});
const saveJson = (name: string, value: unknown) => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
};

export function Prompts() {
  const [saved, setSaved] = useState<LibraryPrompt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState('');
  const [domain, setDomain] = useState<Domain | ''>('');
  const [workflow, setWorkflow] = useState('');
  const [category, setCategory] = useState('');
  const [scope, setScope] = useState<'all' | 'base' | 'saved'>('all');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [sort, setSort] = useState('favorite');
  const [draft, setDraft] = useState<Draft>(blank);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [chips, setChips] = useState<string[]>([]);
  const [working, setWorking] = useState(false);
  const failed = (e: any) => setError(e?.code ?? e?.message ?? String(e));
  const reload = () => api<LibraryPrompt[]>('/comfyui/prompts').then(setSaved, failed);
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'prompts_changed') reload(); }); }, []);

  const update = (patch: Partial<Draft>) => setDraft(previous => ({ ...previous, ...patch }));
  const load = (p: LibraryPrompt, copy = false) => {
    setDraft(draftOf(p));
    setEditingId(!copy && !p.builtin ? p.id : null);
    setChips([]);
    setNotice(t('prompts.loaded'));
  };
  const clear = () => { setEditingId(null); setDraft(blank(domain || 'atelier')); setChips([]); };
  const store = async (data: Draft, id: string | null = null) => {
    if (!data.title.trim() || !data.text.trim()) { setError('prompts.invalid'); return; }
    setWorking(true); setError(null);
    try {
      if (id) await api('/comfyui/prompts/' + encodeURIComponent(id), payload(data), 'PATCH');
      else await api('/comfyui/prompts', payload(data), 'POST');
      await reload();
      setEditingId(null);
      setNotice(t(id ? 'prompts.updated' : 'prompts.saved'));
    } catch (e) { failed(e); }
    finally { setWorking(false); }
  };
  const remove = async (p: LibraryPrompt) => {
    if (!window.confirm(t('prompts.confirm_delete'))) return;
    setWorking(true);
    try {
      await api('/comfyui/prompts/' + encodeURIComponent(p.id), undefined, 'DELETE');
      if (editingId === p.id) clear();
      await reload(); setNotice(t('prompts.deleted'));
    } catch (e) { failed(e); }
    finally { setWorking(false); }
  };
  const copy = async (value: string, p?: LibraryPrompt) => {
    try {
      await navigator.clipboard.writeText(value);
      if (p && !p.builtin) void api('/comfyui/prompts/' + encodeURIComponent(p.id) + '/used', {}).then(reload, failed);
      setNotice(t('prompts.copied'));
    } catch (e) { failed(e); }
  };
  const apply = (p: LibraryPrompt) => {
    window.dispatchEvent(new CustomEvent('vesper:prompt-apply', { detail: {
      domain: p.domain, workflow: p.workflow, text: p.text, negative_text: p.negative_text
    } }));
    if (!p.builtin) void api('/comfyui/prompts/' + encodeURIComponent(p.id) + '/used', {}).then(reload, failed);
    setNotice(t('prompts.applied'));
  };
  const importJson = async (file: File | undefined) => {
    if (!file) return;
    setWorking(true); setError(null);
    try {
      if (file.size > 2_000_000) throw new Error(t('prompts.import_invalid'));
      const parsed: unknown = JSON.parse(await file.text());
      if (!Array.isArray(parsed) || parsed.length > 100) throw new Error(t('prompts.import_invalid'));
      let count = 0;
      for (const raw of parsed) {
        if (!raw || typeof raw !== 'object') continue;
        const p = raw as Partial<LibraryPrompt>;
        if (typeof p.title !== 'string' || !p.title.trim() || typeof p.text !== 'string' || !p.text.trim() ||
            p.title.length > 200 || p.text.length > 20000 || !DOMAINS.includes(p.domain as Domain)) continue;
        const area = p.domain as Domain;
        const ready = { ...blank(area), title: p.title, text: p.text, workflow: validWorkflow(area, p.workflow || '') ? p.workflow! : firstWorkflow(area),
          category: CATEGORIES.includes(p.category as any) ? p.category! : 'general',
          negative_text: typeof p.negative_text === 'string' ? p.negative_text.slice(0,20000) : '',
          trigger: typeof p.trigger === 'string' ? p.trigger.slice(0,80) : '',
          tags: Array.isArray(p.tags) ? p.tags.filter(v => typeof v === 'string').slice(0,20) : [],
          parameters: p.parameters && typeof p.parameters === 'object' && !Array.isArray(p.parameters) ? p.parameters : {} };
        await api('/comfyui/prompts', payload(ready));
        count++;
      }
      await reload();
      setNotice(t('prompts.imported') + ': ' + count);
    } catch (e) { failed(e); }
    finally { setWorking(false); }
  };
  const filtered = [...(scope === 'saved' ? [] : BUILTIN_PROMPTS), ...(scope === 'base' ? [] : saved)]
    .filter(p => (!domain || p.domain === domain) &&
      (!workflow || p.workflow === workflow) && (!category || p.category === category) &&
      (!onlyFavorites || p.favorite) && matchesPrompt(p, filter))
    .sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title) :
      sort === 'used' ? b.uses - a.uses : sort === 'recent' ? (b.updated_at || 0) - (a.updated_at || 0) :
        Number(b.favorite) - Number(a.favorite) || b.uses - a.uses);
  const toggle = (chip: string) => {
    const next = chips.includes(chip) ? chips.filter(v => v !== chip) : [...chips, chip];
    setChips(next);
    const without = draft.text.split(', ').filter(v => !SECTIONS.some(([, items]) => items.includes(v)));
    update({ text: compose(without.join(', '), next) });
  };
  return (
    <Stack gap={3} w="fill" overflow="scroll-y" className="vesper-prompts">
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
      {notice && <Alert tone="info" onDismiss={() => setNotice('')}>{notice}</Alert>}
      <Grid gap={3} min="340px" w="fill" className="vesper-prompts-workspace">
        <Card>
          <CardHeader><CardTitle>{editingId ? t('prompts.edit') : t('prompts.builder')}</CardTitle></CardHeader>
          <CardContent><Stack gap={2}>
            <Row gap={2} wrap>
              <NativeSelect value={draft.domain} aria-label={t('prompts.domain')} onChange={(e: any) => {
                const area = e.currentTarget.value as Domain;
                update({ domain: area, workflow: firstWorkflow(area), kind: kindFor(area) });
              }}>
                {DOMAINS.map(v => <option key={v} value={v}>{domainName(v)}</option>)}
              </NativeSelect>
              <NativeSelect value={draft.workflow} aria-label={t('prompts.workflow')}
                onChange={(e: any) => update({ workflow: e.currentTarget.value })}>
                {WORKFLOWS[draft.domain].map(v => <option key={v} value={v}>{workflowName(v)}</option>)}
              </NativeSelect>
              <NativeSelect value={draft.category} aria-label={t('prompts.category')}
                onChange={(e: any) => update({ category: e.currentTarget.value })}>
                {CATEGORIES.map(v => <option key={v} value={v}>{categoryName(v)}</option>)}
              </NativeSelect>
            </Row>
            <Input value={draft.title} placeholder={t('prompts.title_field')} aria-label={t('prompts.title_field')}
              onInput={(e: any) => update({ title: e.currentTarget.value })} />
            <PromptField editor={<Textarea rows={4} value={draft.text} aria-label={t('prompts.result')}
              placeholder={t('prompts.subject')} onInput={(e: any) => { update({ text: e.currentTarget.value }); setChips([]); }} />}
              actions={<PromptVoiceTranslate value={draft.text} onChange={v => update({ text: v })} />} />
            <Textarea rows={2} value={draft.negative_text} aria-label={t('prompts.negative')}
              placeholder={t('prompts.negative')} onInput={(e: any) => update({ negative_text: e.currentTarget.value })} />
            <Row gap={2} wrap>
              <Input value={draft.trigger} placeholder={t('prompts.trigger')} aria-label={t('prompts.trigger')}
                onInput={(e: any) => update({ trigger: e.currentTarget.value })} />
              <Input value={draft.tags.join(', ')} placeholder={t('prompts.tags')} aria-label={t('prompts.tags')}
                onInput={(e: any) => update({ tags: e.currentTarget.value.split(',').map((v: string) => v.trim()) })} />
            </Row>
            {draft.domain !== 'music' && SECTIONS.map(([section, words]) => (
              <Stack key={section} gap={1}>
                <TypographyMuted>{t('prompts.section.' + section)}</TypographyMuted>
                <Row gap={1} wrap>
                  {words.map(word => <Toggle key={word} size="sm" pressed={chips.includes(word)}
                    onPressedChange={() => toggle(word)}>{word}</Toggle>)}
                </Row>
              </Stack>
            ))}
            <Row gap={1} wrap>
              <Button variant="primary" icon="save" disabled={working || !draft.text.trim() || !draft.title.trim()}
                onClick={() => void store(draft, editingId)}>{editingId ? t('prompts.update') : t('prompts.keep')}</Button>
              <Button icon="copy" disabled={!draft.text} onClick={() => void copy(draft.text)}>{t('prompts.copy')}</Button>
              <Button icon="copy" disabled={!draft.negative_text} onClick={() => void copy(draft.negative_text)}>{t('prompts.copy_negative')}</Button>
              <Button icon="play" disabled={!draft.text} onClick={() => apply({ ...draft, id: editingId || '', favorite: false, uses: 0 })}>{t('prompts.apply')}</Button>
              <Button icon="refresh" variant="ghost" onClick={clear}>{t('prompts.new')}</Button>
            </Row>
          </Stack></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>{t('prompts.library')} <Badge variant="outline">{filtered.length}</Badge></CardTitle></CardHeader>
          <CardContent><Stack gap={2}>
            <Row gap={1} wrap>
              {(['all', 'base', 'saved'] as const).map(v => <Button key={v} size="sm"
                variant={scope === v ? 'primary' : 'outline'} onClick={() => setScope(v)}>{t('prompts.scope_' + v)}</Button>)}
              <Toggle pressed={onlyFavorites} onPressedChange={setOnlyFavorites}>{t('prompts.favorites_only')}</Toggle>
            </Row>
            <Input type="search" value={filter} placeholder={t('prompts.search')} aria-label={t('prompts.search')}
              onInput={(e: any) => setFilter(e.currentTarget.value)} />
            <Row gap={1} wrap>
              <NativeSelect value={domain} aria-label={t('prompts.domain')} onChange={(e: any) => {
                setDomain(e.currentTarget.value as Domain | ''); setWorkflow('');
              }}>
                <option value="">{t('prompts.all_domains')}</option>
                {DOMAINS.map(v => <option key={v} value={v}>{domainName(v)}</option>)}
              </NativeSelect>
              <NativeSelect value={workflow} aria-label={t('prompts.workflow')}
                onChange={(e: any) => setWorkflow(e.currentTarget.value)}>
                <option value="">{t('prompts.all_workflows')}</option>
                {(domain ? WORKFLOWS[domain] : Object.values(WORKFLOWS).flat()).map(v =>
                  <option key={v} value={v}>{workflowName(v)}</option>)}
              </NativeSelect>
              <NativeSelect value={category} aria-label={t('prompts.category')}
                onChange={(e: any) => setCategory(e.currentTarget.value)}>
                <option value="">{t('prompts.all_categories')}</option>
                {CATEGORIES.map(v => <option key={v} value={v}>{categoryName(v)}</option>)}
              </NativeSelect>
              <NativeSelect value={sort} aria-label={t('prompts.sort')} onChange={(e: any) => setSort(e.currentTarget.value)}>
                {['favorite', 'recent', 'used', 'title'].map(v => <option key={v} value={v}>{t('prompts.sort_' + v)}</option>)}
              </NativeSelect>
            </Row>
            <Row gap={1} wrap>
              <Button icon="shuffle" size="sm" variant="outline" onClick={() => {
                const options = BUILTIN_PROMPTS.filter(p => !domain || p.domain === domain);
                if (options.length) load(options[Math.floor(Math.random() * options.length)]);
              }}>{t('prompts.surprise')}</Button>
              <Button icon="download" size="sm" variant="outline" disabled={!saved.length}
                onClick={() => saveJson('vesper-prompts.json', saved.map(draftOf))}>{t('prompts.export')}</Button>
              <Input type="file" accept=".json,application/json" aria-label={t('prompts.import')}
                disabled={working} onChange={(e: any) => { void importJson(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
            </Row>
            {filtered.length === 0 && <TypographyMuted>{t('prompts.empty')}</TypographyMuted>}
            {filtered.map(p => (
              <Item key={p.id}>
                <ItemContent>
                  <ItemTitle>{p.title} <Badge variant="outline">{domainName(p.domain)}</Badge>
                    <Badge variant="outline">{workflowName(p.workflow)}</Badge>
                    {p.builtin && <Badge variant="outline">{t('prompts.base')}</Badge>}
                    {p.favorite && <Badge variant="outline">{t('prompts.favorite')}</Badge>}
                  </ItemTitle>
                  <ItemDescription>{p.text}</ItemDescription>
                  <TypographyMuted>{categoryName(p.category)}
                    {p.trigger && ' · ' + p.trigger}
                    {!p.builtin && ' · ' + p.uses + ' ' + t('prompts.uses')}
                  </TypographyMuted>
                </ItemContent>
                <ItemActions>
                  <Button iconOnly size="sm" variant="ghost" icon="play" title={t('prompts.apply')}
                    onClick={() => apply(p)} />
                  <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('prompts.copy')}
                    onClick={() => void copy(p.text, p)} />
                  {p.negative_text && <Button iconOnly size="sm" variant="ghost" icon="layers"
                    title={t('prompts.copy_negative')} onClick={() => void copy(p.negative_text, p)} />}
                  <Button iconOnly size="sm" variant="ghost" icon="edit" title={t('prompts.edit')}
                    onClick={() => load(p)} />
                  <Button iconOnly size="sm" variant="ghost" icon="copyPlus" title={t('prompts.duplicate')}
                    onClick={() => { load(p, true); setDraft({ ...draftOf(p), title: p.title + ' (copy)' }); }} />
                  {p.builtin
                    ? <Button iconOnly size="sm" variant="ghost" icon="save" title={t('prompts.save_base')}
                        disabled={working} onClick={() => void store(draftOf(p))} />
                    : <>
                        <Button iconOnly size="sm" variant="ghost" icon="star" active={p.favorite}
                          title={t('prompts.favorite')} onClick={() => api('/comfyui/prompts/' + encodeURIComponent(p.id),
                            { favorite: !p.favorite }, 'PATCH').then(reload, failed)} />
                        <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('prompts.remove')}
                          disabled={working} onClick={() => void remove(p)} />
                      </>}
                </ItemActions>
              </Item>
            ))}
          </Stack></CardContent>
        </Card>
      </Grid>
    </Stack>
  );
}
