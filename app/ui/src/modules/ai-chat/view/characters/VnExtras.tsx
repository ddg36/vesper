// The visual novel around the stage: the bond with each character (hearts),
// the chat's feelings over time (a heartbeat line: a point → its message),
// the moments kept (a gallery of memories), three replies to choose from,
// the voice blips and the scene's music, a photo of the moment, and a
// painted background for the place the story is in (ComfyUI).
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Card, CardContent } from '/ui/components/basics/card/Card.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { SimpleImage } from '/ui/components/basics/image/Image.tsx';
import { Grid, Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { t } from '../../../../i18n';
import type { Cast } from '../../scripts/characters/useCast.ts';
import { ambience, blip } from '../../scripts/characters/ambience.ts';
import { draw, promptFor } from '../../scripts/characters/images.ts';
import { photo } from '../../scripts/characters/photo.ts';
import { download } from '../../scripts/characters/porting.ts';
import { emotionColor, pitchOf, spriteFor, valence } from '../../scripts/characters/sprites.ts';
import { fileUrl, uploadPicture, type Binding } from '../../scripts/characters/useLibrary.ts';
import { placeKey } from './VnStage.tsx';
import { Portrait } from './parts.tsx';

/** Five hearts, filled as far as the bond goes (0-100). */
export function Bond({ value, name }: { value: number; name: string }) {
  return (
    <span class="vesper-vn-bond" title={t('chars.vn_bond', { name, n: value })} style={{ '--fill': `${value}%` } as any}>
      <span class="vesper-vn-bond-empty">♥♥♥♥♥</span>
      <span class="vesper-vn-bond-full">♥♥♥♥♥</span>
    </span>
  );
}

/** The chat's feelings in order, warm up and cold down; a point opens its message. */
export function Heartbeat({ cast }: { cast: Cast }) {
  const points = cast.timeline.slice(-40);
  if (points.length < 2) return null;
  const w = 160, h = 26, step = w / (points.length - 1);
  const y = (e: string) => h / 2 - valence(e) * (h / 2 - 3);
  const go = (entryId?: string) => entryId && document.querySelector(`.vesper-entry-${CSS.escape(entryId)}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return (
    <svg class="vesper-vn-heartbeat" width={w} height={h} viewBox={`-3 0 ${w + 6} ${h}`} role="img" aria-label={t('chars.vn_heartbeat')}>
      <polyline points={points.map((p, i) => `${i * step},${y(p.emotion)}`).join(' ')} />
      {points.map((p, i) => (
        <circle key={i} cx={i * step} cy={y(p.emotion)} r={3} fill={emotionColor(p.emotion)} onClick={() => go(p.entryId)}>
          <title>{`${p.name}: ${p.emotion}`}</title>
        </circle>
      ))}
    </svg>
  );
}

/** The moments kept: a gallery, like a visual novel's unlocked pictures. */
export function MemoriesDialog({ cast, chatId, onClose }: { cast: Cast; chatId: string; onClose: () => void }) {
  const all = Object.entries(cast.binding?.data.memories ?? {}).sort((a, b) => b[1].at - a[1].at);
  const forget = (id: string) => api<Binding>(`/ai-chat/chats/${chatId}/character`, { data: { memories: { [id]: null } } }, 'PUT');
  const go = (id: string) => { onClose(); setTimeout(() => document.querySelector(`.vesper-entry-${CSS.escape(id)}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('chars.vn_memories')}</DialogTitle>
          <DialogDescription>{t('chars.vn_memories_help')}</DialogDescription>
        </DialogHeader>
        {!all.length ? (
          <Empty><EmptyHeader><EmptyMedia icon="image" /><EmptyTitle>{t('chars.vn_memories_none')}</EmptyTitle><EmptyDescription>{t('chars.vn_memories_none_help')}</EmptyDescription></EmptyHeader></Empty>
        ) : (
          <Grid min="180px" gap={2}>
            {all.map(([id, m]) => (
              <Card key={id} size="sm" className="vesper-vn-memory">
                {m.sprite && <SimpleImage src={fileUrl(m.sprite)} alt={m.name} aspect="3/4" fit="contain" expandable={false} onClick={() => go(id)} />}
                <CardContent>
                  <Stack gap={1}>
                    <Row gap={1}>
                      <Badge variant="outline" color={emotionColor(m.emotion)}>{m.emotion}</Badge>
                      <Spacer />
                      <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chars.vn_memory_forget')} onClick={() => forget(id).catch(() => {})} />
                    </Row>
                    <TypographyMuted>{m.name} · {new Date(m.at).toLocaleString()}</TypographyMuted>
                    <span class="vesper-vn-memory-line">“{m.line.replace(/[*_]+/g, '')}”</span>
                  </Stack>
                </CardContent>
              </Card>
            ))}
          </Grid>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Three replies to choose from (a click writes it in the box). */
export function VnChoices({ cast, onPick }: { cast: Cast; onPick: (text: string) => void }) {
  if (!cast.active || cast.vn.style === 'off' || !cast.vn.choices || cast.talking) return null;
  if (!cast.choices.length && !cast.choosing) return null;
  return (
    <Row gap={1} wrap className="vesper-vn-choices">
      {cast.choosing ? <TypographyMuted>{t('chars.vn_choices_thinking')}</TypographyMuted>
        : cast.choices.map((c, i) => <Button key={i} size="sm" variant="outline" className="vesper-vn-choice" onClick={() => onPick(c)}>{c}</Button>)}
      <Button iconOnly size="sm" variant="ghost" icon="refresh" disabled={cast.choosing} title={t('chars.vn_choices_again')} onClick={() => cast.askChoices()} />
    </Row>
  );
}

/** The voice blips while a reply is written, and the scene's music. */
export function useVnSound(cast: Cast) {
  const said = useRef(0);
  const last = useRef(0);
  const on = cast.active && cast.vn.style !== 'off';
  const speaker = cast.live?.speaker ?? cast.current.id;
  const text = speaker ? cast.lastWords[speaker] ?? '' : '';
  useEffect(() => {
    if (!on || !cast.vn.blips || !cast.talking) { said.current = text.length; return; }
    const grew = text.length - said.current;
    said.current = text.length;
    const now = performance.now();
    if (grew > 0 && now - last.current > 70) {
      last.current = now;
      const name = cast.members.find(m => m.id === speaker)?.name ?? cast.character?.name ?? '';
      blip(pitchOf(name));
    }
  }, [text.length, cast.talking]);
  useEffect(() => { ambience(on && cast.vn.music ? cast.current.music : null); }, [on, cast.vn.music, cast.current.music]);
  useEffect(() => () => ambience(null), []);
}

/** The moment as a picture: the scene, the cast, the line. */
export async function takePhoto(cast: Cast) {
  const people = cast.character ? [cast.character] : cast.members;
  const speaker = people.find(c => c.id === cast.current.id) ?? people[0];
  const painted = cast.current.place ? cast.binding?.data.scenes?.[placeKey(cast.current.place)] : undefined;
  const background = painted ?? cast.profileBackgroundFor?.(speaker) ?? speaker?.data.background;
  const sprites = people.map(c => {
    const emotion = cast.current.id === c.id ? cast.current.emotion : 'neutral';
    const id = spriteFor((cast.spriteExpressionsFor?.(c) ?? c.data.expressions), emotion, cast.current.entryId ?? '', cast.outfitOf(c)) ?? cast.portraitOf(c);
    return { src: id ? fileUrl(id) : '', speaking: c.id === speaker?.id };
  }).filter(s => s.src);
  const line = cast.current.id ? cast.lastWords[cast.current.id] ?? '' : '';
  const png = await photo({ background: background ? fileUrl(background) : undefined, sprites, name: speaker?.name ?? '', line, accent: emotionColor(cast.current.emotion) });
  download(png, `${speaker?.name ?? 'vesper'} - ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, '-')}.png`);
}

/** A background drawn for the place the story is in, by the person's engine (kept by place). */
export async function paintPlace(cast: Cast, chatId: string): Promise<string> {
  const place = cast.current.place || cast.character?.data.scenario?.slice(0, 120) || cast.group?.name || 'a quiet room';
  const p = await promptFor({ mode: 'background', character: cast.character?.id ?? null, lines: `${place}${cast.current.weather !== 'none' ? `, ${cast.current.weather}` : ''}`, user: cast.you });
  const d = await draw({ prompt: p.prompt, negative: p.negative, width: p.width, height: p.height });
  await api<Binding>(`/ai-chat/chats/${chatId}/character`, { data: { scenes: { [placeKey(place)]: d.file }, ...(cast.current.place ? {} : { place }) } }, 'PUT');
  return place;
}

/** The memories button with its count, opening the gallery. */
export function MemoriesButton({ cast, chatId }: { cast: Cast; chatId: string }) {
  const [open, setOpen] = useState(false);
  const n = Object.keys(cast.binding?.data.memories ?? {}).length;
  return (
    <>
      <Button size="sm" variant="ghost" icon="image" title={t('chars.vn_memories')} onClick={() => setOpen(true)}>{n || ''}</Button>
      {open && <MemoriesDialog cast={cast} chatId={chatId} onClose={() => setOpen(false)} />}
    </>
  );
}

/** A member's own Pi writing now: its face, its name, what it has so far (or its thinking). */
export function MindLive({ cast }: { cast: Cast }) {
  if (!cast.minds || !cast.live) return null;
  const m = cast.members.find(x => x.id === cast.live!.speaker);
  if (!m) return null;
  return (
    <Row gap={2} align="start" className="vesper-mind-live">
      <Portrait name={m.name} avatar={m.avatar} size="sm" shape="circle" />
      <Stack gap={0} grow minW={0}>
        <TypographyMuted>{t('chars.mind_writing', { name: m.name })}</TypographyMuted>
        <span class={cast.live.text ? 'vesper-mind-live-text' : 'vesper-mind-live-thinking'}>{(cast.live.text || cast.live.thinking || '…').slice(-280)}</span>
      </Stack>
    </Row>
  );
}

/** An episode of the minds on their own (or a character's life): how far it is, pause / go on, more turns, stop. */
export function SpectateBar({ cast }: { cast: Cast }) {
  const s = cast.spectate;
  if (!s) return null;
  return (
    <Row gap={2} className="vesper-spectate">
      <span class="vesper-spectate-mark">{cast.minds ? '🎬' : '🌱'}</span>
      <Stack gap={0} grow minW={0}>
        <TypographyMuted>{t(s.paused ? 'chars.watch_paused' : cast.minds ? 'chars.watch_on' : 'chars.life_on', { done: s.done, total: s.total })}</TypographyMuted>
        <span class="vesper-spectate-track"><span style={{ width: `${(s.done / Math.max(1, s.total)) * 100}%` }} /></span>
      </Stack>
      {s.paused
        ? <Button size="sm" variant="outline" icon="play" onClick={cast.resumeWatch}>{t('chars.watch_resume')}</Button>
        : <Button size="sm" variant="ghost" icon="pause" onClick={cast.pauseWatch}>{t('chars.watch_pause')}</Button>}
      <Button size="sm" variant="ghost" icon="plus" onClick={() => cast.moreWatch(6)}>+6</Button>
      <Button iconOnly size="sm" variant="ghost" icon="stop" title={t('chars.watch_stop')} onClick={cast.stopWatch} />
    </Row>
  );
}
