// The visual novel's stage, behind the chat: the scene (a painted place or
// the character's), the sky (rain, snow, petals, sparks, fog, storm), the
// cast standing — each with the sprite its last reply feels, moving as it
// feels, the speaker in front, talking while its reply is written, the
// others turned to them — and the person's persona at the side. Over it:
// a thought cloud while the model thinks, a sign over the speaker's head,
// the screen's jolt on a strong moment, a chapter's title card on a new
// place or a jump in time, and the cast's entrance when a chat opens.
import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Image, ImageSrc } from '/ui/components/basics/image/Image.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../../i18n';
import type { Cast } from '../../scripts/characters/useCast.ts';
import { emoteOf, isJolt, motionOf, spriteFor, spriteOf } from '../../scripts/characters/sprites.ts';
import { fileUrl } from '../../scripts/characters/useLibrary.ts';
import { Portrait } from './parts.tsx';

/** A place's key among the painted scenes (as the server keeps map keys: ≤ 40 characters). */
export const placeKey = (place: string) => place.trim().toLowerCase().slice(0, 40);

const DROPS = Array.from({ length: 36 }, (_, i) => i);

function Sky({ kind }: { kind: string }) {
  if (kind === 'none') return null;
  return (
    <div class={`vesper-vn-sky is-${kind}`}>
      {DROPS.map(i => <span key={i} style={{ '--x': `${(i * 37) % 100}%`, '--d': `${(i * 0.29) % 4}s`, '--s': `${0.7 + ((i * 13) % 10) / 10}` } as any} />)}
    </div>
  );
}

export function VnStage({ cast }: { cast: Cast }) {
  const people = cast.character ? [cast.character] : cast.members;
  const muted = new Set(cast.roster.filter(m => m.muted).map(m => m.id));
  // A member whose own Pi is writing stands in front while it writes.
  const speaking = cast.live?.speaker ?? (cast.youLast ? 'you' : cast.current.id ?? cast.character?.id ?? null);
  const speakerAt = people.findIndex(c => c.id === speaking);
  const painted = cast.current.place ? cast.binding?.data.scenes?.[placeKey(cast.current.place)] : undefined;
  const scene = painted ?? people.find(c => c.id === speaking)?.data.background ?? people.find(c => cast.profileBackgroundFor?.(c) ?? c?.data.background)?.data.background;

  // A strong moment shakes the screen once (its reply, not while it is written).
  const [jolt, setJolt] = useState(0);
  useEffect(() => {
    if (cast.current.entryId && !cast.talking && isJolt(cast.current.emotion)) setJolt(Date.now());
  }, [cast.current.entryId, cast.current.emotion, cast.talking]);
  useEffect(() => { if (!jolt) return; const id = setTimeout(() => setJolt(0), 700); return () => clearTimeout(id); }, [jolt]);

  // The entrance, when a chat opens empty; a chapter's card, when the story moves.
  const [intro, setIntro] = useState(cast.empty);
  useEffect(() => { if (!intro) return; const id = setTimeout(() => setIntro(false), 3200); return () => clearTimeout(id); }, [intro]);
  const [chapter, setChapter] = useState(cast.chapter);
  useEffect(() => { setChapter(cast.chapter); if (!cast.chapter) return; const id = setTimeout(() => setChapter(null), 3400); return () => clearTimeout(id); }, [cast.chapter?.at]);

  const you = cast.youAvatar;
  return (
    <div class={['vesper-vn-layer', jolt && 'is-jolt'].filter(Boolean).join(' ')} aria-hidden="true">
      <Row gap={4} justify="center" align="end" className={['vesper-vn-stage', cast.vn.focus && 'is-focus', scene && 'has-scene'].filter(Boolean).join(' ')}
        style={scene ? { backgroundImage: `url(${fileUrl(scene)})` } : undefined}>
        {you && (
          <Stack align="center" className={['vesper-vn-sprite', 'is-you', speaking === 'you' && 'is-speaking'].filter(Boolean).join(' ')}>
            <Image fit="contain" variant="sprite"><ImageSrc src={you} alt="" loading="eager" /></Image>
          </Stack>
        )}
        {people.map((c, i) => {
          // Before the first message: the greeting on show sets the face.
          const greeting = cast.empty ? (cast.character ? cast.greetings[cast.greeting] : c.data.group_greetings?.[0] || c.data.first_mes) : '';
          const words = cast.lastWords[c.id] ?? greeting ?? '';
          const outfit = cast.outfitOf(c);
          const byWords = spriteOf(c.data.expressions, words, cast.lastEntry[c.id] ?? '', outfit);
          // A model's reading (now, or kept with the chat) wins over the words.
          const kept = cast.lastEntry[c.id] ? cast.binding?.data.felt?.[cast.lastEntry[c.id]!] : undefined;
          const model = (cast.felt[c.id]?.text === words.trim() ? cast.felt[c.id].emotion : null) ?? kept ?? null;
          const emotion = model ?? byWords.emotion;
          const id = model ? spriteFor((cast.spriteExpressionsFor?.(c) ?? c.data.expressions), model, cast.lastEntry[c.id] ?? '', outfit) : byWords.id;
          const cover = cast.portraitOf(c);
          const src = id ? fileUrl(id) : cover ? fileUrl(cover) : '';
          const reading = cast.reading.includes(c.id);
          const front = c.id === speaking;
          const look = !front && speakerAt >= 0 ? (speakerAt > i ? 'look-right' : 'look-left') : '';
          return (
            <Stack key={c.id} align="center" title={emotion} data-emotion={emotion}
              className={['vesper-vn-sprite', `is-${motionOf(emotion)}`, front && 'is-speaking', front && cast.talking && 'is-talking', look, !id && 'fx', muted.has(c.id) && 'is-muted'].filter(Boolean).join(' ')}>
              {front && cast.thought && <Badge variant="outline" className="vesper-vn-thought">{cast.thought.slice(-110)}</Badge>}
              {front && !cast.thought && (reading || emoteOf(emotion)) && <Badge key={`${emotion}:${words.length}:${reading}`} variant="outline" className="vesper-vn-emote">{reading ? '…' : emoteOf(emotion)}</Badge>}
              {src ? <Image key={`${src}|${emotion}`} fit="contain" variant="sprite"><ImageSrc src={src} alt="" loading="eager" /></Image> : <Portrait name={c.name} avatar={null} size="xl" shape="rounded" />}
            </Stack>
          );
        })}
      </Row>
      <Sky kind={cast.current.weather} />
      {jolt > 0 && <div class="vesper-vn-flash" />}
      {chapter && (
        <Stack align="center" justify="center" className="vesper-vn-card is-chapter">
          <span class="vesper-vn-card-kicker">{chapter.kind === 'episode' ? `🎬 ${t('chars.vn_episode', { n: chapter.n })}` : chapter.kind === 'end' ? t('chars.vn_episode_end_kicker', { n: chapter.n }) : t('chars.vn_chapter', { n: chapter.n })}</span>
          <strong>{chapter.title || (chapter.kind === 'episode' ? cast.group?.name : chapter.kind === 'end' ? t('chars.vn_episode_end') : t('chars.vn_later'))}</strong>
        </Stack>
      )}
      {intro && (
        <Stack align="center" justify="center" className="vesper-vn-card is-intro" onClick={() => setIntro(false)}>
          <Row gap={2} justify="center">{people.slice(0, 4).map(c => <Portrait key={c.id} name={c.name} avatar={c.avatar} size="xl" shape="rounded" />)}</Row>
          <strong>{cast.character?.name ?? cast.group?.name}</strong>
          <span class="vesper-vn-card-kicker">{(cast.character?.data.creator_notes || cast.character?.data.description || cast.group?.data.description || '').split('\n')[0].slice(0, 90)}</span>
        </Stack>
      )}
    </div>
  );
}
