// Prompts (ComfyUI's sub-feature): build an image or video prompt from
// chips, keep it in the library, copy it where it goes. Agents read and keep
// prompts with prompts.list / prompts.save.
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
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { api } from '../../../../api';
import { onEvent } from '../../../../events';
import { errorText, t } from '../../../../i18n';

interface Prompt { id: string; title: string; text: string; kind: 'image' | 'video' | 'text'; tags: string[]; favorite: boolean; uses: number }

// The builder's words stay English: image models read English best.
const SECTIONS: [string, string[]][] = [
  ['style', ['photorealistic', 'cinematic', 'anime', 'watercolor', 'oil painting', '3D render', 'pixel art', 'line art']],
  ['lighting', ['golden hour', 'soft light', 'studio lighting', 'neon', 'backlit', 'volumetric light', 'moody']],
  ['camera', ['close-up', 'wide shot', 'aerial view', 'low angle', '35mm', '85mm portrait', 'shallow depth of field']],
  ['mood', ['serene', 'dramatic', 'whimsical', 'dark', 'vibrant']],
  ['quality', ['highly detailed', 'sharp focus', '8k', 'clean composition']],
];

export function compose(subject: string, chips: string[]) {
  return [subject.trim(), ...chips].filter(Boolean).join(', ');
}

function Builder({ onSave }: { onSave: (text: string) => void }) {
  const [subject, setSubject] = useState('');
  const [chips, setChips] = useState<string[]>([]);
  const [text, setText] = useState<string | null>(null);
  const toggle = (chip: string) => { setText(null); setChips(list => (list.includes(chip) ? list.filter(c => c !== chip) : [...list, chip])); };
  const value = text ?? compose(subject, chips);
  return (
    <Card>
      <CardHeader><CardTitle>{t('prompts.builder')}</CardTitle></CardHeader>
      <CardContent><Stack gap={3}>
        <Input value={subject} placeholder={t('prompts.subject')} aria-label={t('prompts.subject')} onInput={(e: any) => { setText(null); setSubject(e.currentTarget.value); }} />
        {SECTIONS.map(([section, words]) => (
          <Stack key={section} gap={1}>
            <strong class="vesper-prompts-section">{t(`prompts.section.${section}`)}</strong>
            <Row gap={1} wrap>
              {words.map(word => <Toggle key={word} size="sm" pressed={chips.includes(word)} onPressedChange={() => toggle(word)}>{word}</Toggle>)}
            </Row>
          </Stack>
        ))}
        <Textarea rows={3} value={value} aria-label={t('prompts.result')} onInput={(e: any) => setText(e.currentTarget.value)} />
        <Row gap={2}>
          <Button icon="copy" disabled={!value} onClick={() => navigator.clipboard?.writeText(value)}>{t('prompts.copy')}</Button>
          <Button variant="primary" icon="save" disabled={!value} onClick={() => onSave(value)}>{t('prompts.keep')}</Button>
        </Row>
      </Stack></CardContent>
    </Card>
  );
}

export function Prompts() {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [kind, setKind] = useState('');
  const failed = (e: any) => setError(e.code ?? String(e));
  const reload = () => api<Prompt[]>('/comfyui/prompts').then(setPrompts, failed);
  useEffect(() => { reload(); return onEvent(e => { if (e.type === 'prompts_changed') reload(); }); }, []);
  const save = (text: string) => {
    const title = text.split(',')[0].trim().slice(0, 80) || t('prompts.untitled');
    api('/comfyui/prompts', { title, text, kind: 'image' }).then(reload, failed);
  };
  const words = filter.trim().toLowerCase();
  const shown = prompts.filter(p => (!kind || p.kind === kind) && (!words || `${p.title} ${p.text} ${p.tags.join(' ')}`.toLowerCase().includes(words)));
  return (
    <Stack gap={4} className="vesper-prompts">
      {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
      <Grid gap={4} min="320px">
        <Builder onSave={save} />
        <Card>
          <CardHeader><CardTitle>{t('prompts.library')}</CardTitle></CardHeader>
          <CardContent><Stack gap={2}>
            <Row gap={2} wrap>
              <Input type="search" value={filter} placeholder={t('prompts.search')} aria-label={t('prompts.search')} onInput={(e: any) => setFilter(e.currentTarget.value)} />
              <NativeSelect value={kind} aria-label={t('prompts.kind')} onChange={(e: any) => setKind(e.currentTarget.value)}>
                <option value="">{t('prompts.all')}</option>
                {['image', 'video', 'text'].map(k => <option key={k} value={k}>{t(`prompts.kind_${k}`)}</option>)}
              </NativeSelect>
            </Row>
            {shown.map(p => (
              <Item key={p.id}>
                <ItemContent>
                  <ItemTitle>{p.title} <Badge variant="outline">{t(`prompts.kind_${p.kind}`)}</Badge></ItemTitle>
                  <ItemDescription>{p.text}</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button iconOnly size="sm" variant="ghost" icon="star" className={p.favorite ? 'vesper-prompts-fav' : ''} title={t('prompts.favorite')}
                    onClick={() => api(`/comfyui/prompts/${p.id}`, { favorite: !p.favorite }, 'PATCH').then(reload, failed)} />
                  <Button iconOnly size="sm" variant="ghost" icon="copy" title={t('prompts.copy')}
                    onClick={() => { navigator.clipboard?.writeText(p.text); api(`/comfyui/prompts/${p.id}/used`, {}).then(reload); }} />
                  <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('prompts.remove')} onClick={() => api(`/comfyui/prompts/${p.id}`, undefined, 'DELETE').then(reload, failed)} />
                </ItemActions>
              </Item>
            ))}
          </Stack></CardContent>
        </Card>
      </Grid>
    </Stack>
  );
}
