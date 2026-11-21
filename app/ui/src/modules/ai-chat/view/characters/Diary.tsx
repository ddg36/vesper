// A life's diary: what the chat kept (crate binding `memories`: each strong moment, its feeling,
// the line, the sprite of it) day by day, newest first; what the character is after now, where
// it is, its chapter and episodes. Read only: the moments are kept as the story goes.
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted, TypographySmall } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import type { Cast } from '../../scripts/characters/useCast.ts';
import { emoteOf } from '../../scripts/characters/sprites.ts';
import { fileUrl, type Memory } from '../../scripts/characters/useLibrary.ts';

const dayOf = (at: number) => new Date(at).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
const timeOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** The kept moments by day, newest first. */
export function diaryDays(memories: Record<string, Memory>, day = dayOf): { day: string; moments: Memory[] }[] {
  const days: { day: string; moments: Memory[] }[] = [];
  for (const m of Object.values(memories).sort((a, b) => b.at - a.at)) {
    const d = day(m.at);
    if (days.at(-1)?.day === d) days.at(-1)!.moments.push(m);
    else days.push({ day: d, moments: [m] });
  }
  return days;
}

export function DiaryDialog({ cast, onClose }: { cast: Cast; onClose: () => void }) {
  const data = cast.binding?.data ?? {};
  const days = diaryDays(data.memories ?? {});
  const who = cast.character?.name ?? cast.group?.name ?? '';
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent className="vesper-diary">
        <DialogHeader>
          <DialogTitle>{t('chars.diary_title', { name: who })}</DialogTitle>
          <DialogDescription>{t('chars.diary_help')}</DialogDescription>
        </DialogHeader>
        <Row gap={1} wrap>
          {data.goal && <Badge variant="secondary">🎯 {data.goal}</Badge>}
          {cast.current.place && <Badge variant="outline">📍 {cast.current.place}</Badge>}
          {data.time && <Badge variant="outline">🕒 {t(`chars.time_${data.time}`)}</Badge>}
          {data.chapter && <Badge variant="outline">{t('chars.diary_chapter', { n: data.chapter })}</Badge>}
          {data.episode ? <Badge variant="outline">{t('chars.diary_episodes', { n: data.episode })}</Badge> : null}
        </Row>
        <Stack gap={3} overflow="scroll-y" className="vesper-diary-days">
          {days.length ? days.map(d => (
            <Stack key={d.day} gap={1}>
              <TypographySmall>{d.day}</TypographySmall>
              {d.moments.map(m => (
                <Row key={`${m.at}-${m.character}`} gap={2} align="start" className="vesper-diary-moment">
                  {m.sprite ? <img src={fileUrl(m.sprite)} alt={m.emotion} class="vesper-diary-sprite" /> : <span class="vesper-diary-sprite" />}
                  <Stack gap={0} minW={0}>
                    <Row gap={1} align="center"><b>{emoteOf(m.emotion)} {m.name}</b><TypographyMuted>{m.emotion} · {timeOf(m.at)}</TypographyMuted></Row>
                    <span class="vesper-diary-line">{m.line}</span>
                  </Stack>
                </Row>
              ))}
            </Stack>
          )) : <TypographyMuted>{t('chars.diary_empty')}</TypographyMuted>}
        </Stack>
      </DialogContent>
    </Dialog>
  );
}
