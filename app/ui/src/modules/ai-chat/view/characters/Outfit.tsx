// The character's portrait changed, not drawn again: other clothes (or anything asked) by an
// image editor (Qwen Image Edit), face, body and style kept. Each result goes to the gallery;
// the person picks whether it becomes the portrait, edits it further, or keeps it as a named
// outfit (its own expressions, worn where its places call for it).
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import type { CardData } from '../../scripts/characters/card.ts';
import { fileUrl, type Library, type Rec } from '../../scripts/characters/useLibrary.ts';

const OUTFITS = ['casual clothes, jeans and a hoodie', 'pajamas', 'a summer dress', 'a swimsuit', 'a red kimono with a gold obi', 'a formal black suit', 'fantasy armor', 'a winter coat and a scarf', 'a maid outfit', 'a wedding dress'];
// Adults with NSFW on only (the server says no otherwise).
const INTIMATE = ['lingerie', 'nothing: nude'];

export function OutfitDialog({ rec, lib, onClose }: { rec: Rec<CardData>; lib: Library; onClose: () => void }) {
  const [from, setFrom] = useState(rec.avatar ?? '');
  const [made, setMade] = useState<string | null>(null);
  const [asked, setAsked] = useState('');
  const [words, setWords] = useState('');
  const [working, setWorking] = useState(false);
  const [said, setSaid] = useState('');
  const [nsfw, setNsfw] = useState(false);
  const [name, setName] = useState('');
  const [when, setWhen] = useState('');
  const [intimate, setIntimate] = useState(false);
  const outfits = rec.data.outfits ?? {};
  const keep = () => lib.save('character', rec.id, { data: { outfits: { [name.trim()]: { cover: made, change: asked, when: when.trim(), nsfw: intimate } } } })
    .then(() => { setSaid(t('chars.outfit_kept', { name: name.trim() })); setName(''); setWhen(''); }, (e: any) => setSaid(errorText(e?.code ?? String(e))));
  useEffect(() => {
    api<any>('/ai-chat/roleplay').then(s => setNsfw(Boolean(s.images?.nsfw)), () => {});
    // ComfyUI lets go of the drawing model now: the first change waits less for Qwen.
    api('/ai-chat/images/warm', { family: 'edit' }).catch(() => {});
  }, []);
  const edit = (change: string) => {
    setWorking(true); setSaid(''); setAsked(change);
    api<{ file: string }>('/ai-chat/images/edit', { character: rec.id, change, from })
      .then(r => setMade(r.file), (e: any) => setSaid(errorText(e?.code ?? e?.message ?? String(e))))
      .finally(() => setWorking(false));
  };
  const outfit = (o: string, lewd = false) => { setIntimate(lewd); edit(`Change ${rec.name}'s outfit to: ${o}`); };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent className="vesper-outfit">
        <DialogHeader>
          <DialogTitle>{t('chars.outfit_title', { name: rec.name })}</DialogTitle>
          <DialogDescription>{t('chars.outfit_help')}</DialogDescription>
        </DialogHeader>
        <Stack gap={2}>
          <Row gap={2} className="vesper-outfit-pair">
            <img src={fileUrl(from)} alt={rec.name} className="vesper-outfit-picture" />
            {made && <img key={made} src={fileUrl(made)} alt={asked} className={['vesper-outfit-picture', working && 'is-working'].filter(Boolean).join(' ')} />}
            {!made && working && <div class="vesper-outfit-picture is-working" />}
          </Row>
          <Row gap={1} wrap>
            {OUTFITS.map(o => <Button key={o} size="sm" variant="outline" disabled={working} onClick={() => outfit(o)}>{o}</Button>)}
            {nsfw && INTIMATE.map(o => <Button key={o} size="sm" variant="outline" disabled={working} onClick={() => outfit(o, true)}>🔞 {o}</Button>)}
          </Row>
          <Row gap={1} align="center">
            <Input size="sm" value={words} placeholder={t('chars.outfit_placeholder')} aria-label={t('chars.outfit_free')}
              onInput={(e: Event) => setWords((e.currentTarget as HTMLInputElement).value)}
              onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter' && words.trim() && !working) edit(words.trim()); }} />
            <Button size="sm" variant="primary" icon="wand" loading={working} disabled={working || !words.trim()} onClick={() => edit(words.trim())}>{t('chars.outfit_go')}</Button>
          </Row>
          {made && !working && (
            <Row gap={1} align="center" wrap className="vesper-outfit-keep">
              <Input size="sm" value={name} placeholder={t('chars.outfit_name')} aria-label={t('chars.outfit_name')} onInput={(e: Event) => setName((e.currentTarget as HTMLInputElement).value.replace(/[@#]/g, '').slice(0, 30))} />
              <Input size="sm" value={when} placeholder={t('chars.outfit_when')} aria-label={t('chars.outfit_when')} title={t('chars.outfit_when_help')} onInput={(e: Event) => setWhen((e.currentTarget as HTMLInputElement).value)} />
              <Button size="sm" variant="outline" icon="bookmark" disabled={!name.trim()} onClick={keep}>{intimate ? `🔞 ${t('chars.outfit_keep')}` : t('chars.outfit_keep')}</Button>
            </Row>
          )}
          {Object.keys(outfits).length > 0 && (
            <Row gap={1} wrap align="center">
              <TypographyMuted>{t('chars.outfits')}</TypographyMuted>
              {Object.entries(outfits).map(([n, o]) => (
                <Badge key={n} variant="outline" title={o.when ? t('chars.outfit_worn_at', { when: o.when }) : o.change}
                  onRemove={() => lib.save('character', rec.id, { data: { outfits: { [n]: null } } }).catch(() => {})} removeLabel={t('chars.outfit_remove')}>{o.nsfw ? '🔞 ' : ''}{n}</Badge>
              ))}
            </Row>
          )}
          {working && <Badge variant="secondary">{t('chars.outfit_working')}</Badge>}
          {said && <TypographyMuted>{said}</TypographyMuted>}
        </Stack>
        <DialogFooter>
          {made && <Button variant="ghost" icon="refresh" disabled={working} onClick={() => edit(asked)} title={t('chars.outfit_again_help')}>{t('chars.outfit_again')}</Button>}
          {made && <Button variant="ghost" icon="layers" disabled={working} onClick={() => { setFrom(made); setMade(null); }} title={t('chars.outfit_further_help')}>{t('chars.outfit_further')}</Button>}
          <Spacer />
          {made && <Button variant="primary" icon="user" disabled={working} onClick={() => lib.save('character', rec.id, { avatar: made }).then(onClose, (e: any) => setSaid(errorText(e?.code ?? String(e))))}>{t('chars.outfit_use')}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
