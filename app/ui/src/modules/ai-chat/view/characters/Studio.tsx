// The character's studio (experimental): pictures of the character as the
// person dresses, poses and places it — not the chat's scene. Twenty parts,
// each typed or picked from suggestions (image-generator keywords), its look
// kept on the card (the picture prefix every mode uses), drawn by the
// person's engine into the gallery and album. The prompt and its rating's
// rules are put together by the server (crate characters/images.rs studio).
import { useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Field, FieldDescription, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { SimpleImage } from '/ui/components/basics/image/Image.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import studioParts from '../../scripts/characters/studioParts.json';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import type { Cast } from '../../scripts/characters/useCast.ts';
import { fileUrl } from '../../scripts/characters/useLibrary.ts';
import type { Act } from '../chat/MessageTools.tsx';

/** The parts in the order they go in the prompt, each with suggestions (any words can be typed). */
/** The studio's parts and each one's choices (data: studioParts.json, changed there without code). */
export const PARTS: { key: string; options: string[] }[] = studioParts;
const SIZES: Record<string, [number, number]> = { portrait: [832, 1216], landscape: [1216, 832], square: [1024, 1024] };
/** A card's looks as picture keywords: vesper's own, else a SillyTavern card's (`sd_character_prompt`). */
const looksOf = (c: any) => String(c?.data?.image_prompt?.positive?.trim() || c?.data?.extensions?.sd_character_prompt?.positive || '');

const RANDOM = ['framing', 'angle', 'pose', 'expression', 'gaze', 'place', 'time', 'light'];

export function StudioDialog({ cast, chatId, act, onClose }: { cast: Cast; chatId: string; act: Act; onClose: () => void }) {
  const people = cast.character ? [cast.character] : cast.members;
  const [who, setWho] = useState(cast.current.id ?? people[0]?.id ?? '');
  const c = people.find(p => p.id === who) ?? people[0];
  const [parts, setParts] = useState<Record<string, string>>({ framing: 'upper body', expression: 'smile', gaze: 'looking at viewer' });
  const [size, setSize] = useState('portrait');
  const [rating, setRating] = useState('safe');
  const [count, setCount] = useState(1);
  const [negative, setNegative] = useState('');
  const [looks, setLooks] = useState<string>(looksOf(c));
  const [prompt, setPrompt] = useState('');
  const [working, setWorking] = useState('');
  const [said, setSaid] = useState('');
  const [drawn, setDrawn] = useState<{ file: string; seed: number; prompt: string }[]>([]);
  // Looks the model wrote that read as young ("young girl", "petite"): said, and rewritten as an adult's on a click.
  const [ambiguous, setAmbiguous] = useState(false);
  if (!c) return null;
  const nsfw = Boolean(cast.settings?.images?.nsfw);
  const fail = (e: any) => setSaid(errorText(e?.code ?? e?.message ?? String(e)));
  const run = (label: string, job: () => Promise<unknown>) => { setWorking(label); setSaid(''); job().catch(fail).finally(() => setWorking('')); };
  const body = (dry: boolean) => ({
    character: c.id, persona: cast.persona?.id ?? null, chat: chatId, dry, count, rating, negative,
    parts: PARTS.map(p => parts[p.key] ?? '').filter(x => x.trim()), width: SIZES[size][0], height: SIZES[size][1],
  });
  const keepLooks = (value: string) => api(`/ai-chat/characters/${c.id}`, { data: { image_prompt: { ...((c.data as any).image_prompt ?? {}), positive: value.trim() } } }, 'PATCH');
  const cardLooks = async (adult = false) => {
    const r = await api<{ looks: string; ambiguous?: boolean }>('/ai-chat/images/looks', { character: c.id, adult });
    setLooks(r.looks);
    setAmbiguous(Boolean(r.ambiguous));
    return r.looks;
  };
  const writeLooks = () => run('looks', () => cardLooks());
  // Without looks the picture would be a stranger: written from the card first, then kept.
  const looksReady = async () => keepLooks(looks.trim() ? looks : await cardLooks());
  const seePrompt = () => run('prompt', async () => { await looksReady(); const r = await api<{ prompt: string; negative: string }>('/ai-chat/images/studio', body(true)); setPrompt(`${r.prompt}\n— ${r.negative}`); });
  const go = () => run('draw', async () => {
    await looksReady();
    const r = await api<{ prompt: string; pictures: { file: string; seed: number }[] }>('/ai-chat/images/studio', body(false));
    setPrompt(r.prompt);
    setDrawn(list => [...r.pictures.map(p => ({ ...p, prompt: r.prompt })), ...list]);
  });
  const shuffle = () => setParts(p => Object.fromEntries([...Object.entries(p), ...RANDOM.filter(k => !p[k]?.trim()).map(k => {
    const options = PARTS.find(x => x.key === k)!.options;
    return [k, options[Math.floor(Math.random() * options.length)]];
  })]));
  const toChat = (d: { file: string; seed: number; prompt: string }) => run('to_chat', () => act({
    type: 'message-insert', kind: 'image', text: `[${c.name} sends a picture: ${d.prompt}]`,
    details: { file: d.file, files: [d.file], at: 0, prompt: d.prompt, seed: d.seed, mode: 'studio', by: { id: c.id, name: c.name } },
  }));
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent className="vesper-char-studio">
        <DialogHeader>
          <DialogTitle>{t('studio.title', { name: c.name })}</DialogTitle>
          <DialogDescription>{t('studio.help')}</DialogDescription>
        </DialogHeader>
        <Stack gap={3} overflow="scroll-y" className="vesper-char-studio-body">
          {people.length > 1 && (
            <NativeSelect value={c.id} aria-label={t('studio.who')} onChange={(e: any) => { setWho(e.currentTarget.value); const next = people.find(p => p.id === e.currentTarget.value); setLooks(looksOf(next)); }}>
              {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          )}
          <Field orientation="vertical">
            <FieldLabel>{t('studio.looks')}</FieldLabel>
            <FieldDescription>{t('studio.looks_help')}</FieldDescription>
            <Textarea rows={3} value={looks} aria-label={t('studio.looks')} onInput={(e: Event) => setLooks((e.currentTarget as HTMLTextAreaElement).value)} />
            <Row gap={1}><Button size="sm" variant="ghost" icon="sparkles" loading={working === 'looks'} disabled={Boolean(working)} onClick={writeLooks}>{t('studio.looks_write')}</Button></Row>
            {ambiguous && (
              <Row gap={1} align="center" wrap className="vesper-looks-ambiguous">
                <TypographyMuted>⚠ {t('studio.looks_ambiguous')}</TypographyMuted>
                <Button size="sm" variant="outline" loading={working === 'adult'} disabled={Boolean(working)} onClick={() => run('adult', () => cardLooks(true))}>{t('studio.looks_adult')}</Button>
              </Row>
            )}
          </Field>
          <Grid min="200px" gap={2}>
            {PARTS.map(p => (
              <Field key={p.key} orientation="vertical">
                <FieldLabel htmlFor={`studio-${p.key}`}>{t(`studio.part_${p.key}`)}</FieldLabel>
                <Input id={`studio-${p.key}`} size="sm" list={`studio-${p.key}-list`} value={parts[p.key] ?? ''} placeholder={p.options.slice(0, 2).join(', ')}
                  onInput={(e: Event) => setParts(x => ({ ...x, [p.key]: (e.currentTarget as HTMLInputElement).value }))} />
                <datalist id={`studio-${p.key}-list`}>
                  {p.options.filter(o => nsfw || !['lingerie', 'nude', 'seductive smile'].includes(o)).map(o => <option key={o} value={o} />)}
                </datalist>
              </Field>
            ))}
            <Field orientation="vertical">
              <FieldLabel>{t('studio.part_size')}</FieldLabel>
              <NativeSelect value={size} aria-label={t('studio.part_size')} onChange={(e: any) => setSize(e.currentTarget.value)}>
                {Object.keys(SIZES).map(k => <option key={k} value={k}>{t(`studio.size_${k}`)}</option>)}
              </NativeSelect>
            </Field>
            <Field orientation="vertical">
              <FieldLabel>{t('studio.part_rating')}</FieldLabel>
              <NativeSelect value={rating} aria-label={t('studio.part_rating')} disabled={!nsfw} title={nsfw ? '' : t('studio.nsfw_off')} onChange={(e: any) => setRating(e.currentTarget.value)}>
                {['safe', 'suggestive', 'explicit'].map(k => <option key={k} value={k}>{t(`studio.rating_${k}`)}</option>)}
              </NativeSelect>
            </Field>
            <Field orientation="vertical">
              <FieldLabel>{t('studio.count')}</FieldLabel>
              <NativeSelect value={String(count)} aria-label={t('studio.count')} onChange={(e: any) => setCount(Number(e.currentTarget.value))}>
                {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}
              </NativeSelect>
            </Field>
            <Field orientation="vertical">
              <FieldLabel htmlFor="studio-negative">{t('studio.negative')}</FieldLabel>
              <Input id="studio-negative" size="sm" value={negative} onInput={(e: Event) => setNegative((e.currentTarget as HTMLInputElement).value)} />
            </Field>
          </Grid>
          {!nsfw && <TypographyMuted>{t('studio.nsfw_off')}</TypographyMuted>}
          {prompt && <details class="vesper-picture-prompt" open><summary>{t('pics.prompt')}</summary><span>{prompt}</span></details>}
          {said && <TypographyMuted>{said}</TypographyMuted>}
          {drawn.length > 0 && (
            <Grid min="160px" gap={2}>
              {drawn.map(d => (
                <Stack key={d.file} gap={1}>
                  <SimpleImage src={fileUrl(d.file)} alt={d.prompt} fit="cover" aspect="3/4" />
                  <Row gap={1}><Badge variant="outline">#{d.seed}</Badge><Spacer /><Button size="sm" variant="ghost" icon="send" disabled={Boolean(working)} onClick={() => toChat(d)}>{t('album.to_chat')}</Button></Row>
                </Stack>
              ))}
            </Grid>
          )}
        </Stack>
        <DialogFooter>
          <Button variant="ghost" icon="shuffle" onClick={shuffle} title={t('studio.shuffle_help')}>{t('studio.shuffle')}</Button>
          <Button variant="ghost" onClick={() => setParts({})}>{t('studio.clear')}</Button>
          <Spacer />
          <Button variant="ghost" icon="eye" loading={working === 'prompt'} disabled={Boolean(working)} onClick={seePrompt}>{t('studio.see_prompt')}</Button>
          <Button variant="primary" icon="brush" loading={working === 'draw'} disabled={Boolean(working)} onClick={go}>{working === 'draw' ? t('pics.drawing') : t('studio.draw')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
