// One activity line based on Pi events; context occupancy is not prompt-read progress.
import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Card } from '/ui/components/basics/card/Card.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CollapsibleLine } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { TypographyMuted, TypographySmall } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { chatActivity, contextOccupancy } from '../../scripts/chat/activity.ts';
import { formatElapsed } from '../../scripts/chat/piStatus.ts';
import type { ActivityRecord, Transcript } from '../../scripts/chat/transcript.ts';
import type { Slot } from '../../scripts/chat/pulse.ts';

const number = (n: number) => n.toLocaleString();
const short = (n: number) => n >= 1000 ? String(Number((n / 1000).toFixed(1))) + 'K' : number(n);
const RECENT_MS = 15_000;

function ActivityHistory({ records }: { records?: ActivityRecord[] }) {
  if (!records?.length) return null;
  return <Stack gap={1} w="fill" h="hug">
    {records.slice(-5).reverse().map(item =>
      <TypographySmall key={item.endedAt}>
        {t('chat.activity.' + (item.aborted ? 'aborted' : item.kind === 'response' ? 'turn_complete' : 'complete'))}
        {' · ' + formatElapsed(item.ms)}
        {item.firstTokenMs != null ? ' · ' + t('chat.activity.first_output') + ' ' + formatElapsed(item.firstTokenMs) : ''}
        {item.output ? ' · ' + short(item.output) + ' ' + t('chat.activity.output') : ''}
        {item.tpsApprox != null ? ' · ≈' + item.tpsApprox + ' tok/s' : ''}
        {item.before && item.after != null ? ' · ' + short(item.before) + ' → ' + short(item.after) : ''}
      </TypographySmall>)}
  </Stack>;
}

export function ChatActivity({ transcript, contextTokens, contextWindow, slot }: {
  transcript: Transcript; contextTokens: number; contextWindow?: number; slot?: Slot | null;
}) {
  const [now, setNow] = useState(Date.now());
  const phase = chatActivity(transcript, slot);
  const compact = transcript.lastCompaction;
  const turn = transcript.lastTurn;
  const latestIsCompact = !!compact && (!transcript.lastTurnEndedAt || compact.endedAt >= transcript.lastTurnEndedAt);
  const endAt = latestIsCompact ? compact?.endedAt : transcript.lastTurnEndedAt;
  const finished = !phase && endAt != null && now - endAt >= 0 && now - endAt < RECENT_MS;
  const turnFinished = finished && !latestIsCompact;
  const ticking = !!phase || (endAt != null && Date.now() - endAt < RECENT_MS);
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking, transcript.busy, transcript.compacting, endAt]);
  if (!phase && !finished) {
    return transcript.activityHistory?.length
      ? <Stack w="fill" h="hug" maxW={650} gap={0}>
          <CollapsibleLine kind="aside" label={t('chat.activity.history')}>
            <ActivityHistory records={transcript.activityHistory} />
          </CollapsibleLine>
        </Stack>
      : null;
  }

  const compacting = phase?.phase === 'compacting';
  const elapsedAt = compacting ? transcript.compactionStartedAt : transcript.startedAt;
  const elapsed = phase ? formatElapsed(elapsedAt ? Math.max(0, now - elapsedAt) : null)
    : turnFinished && turn ? formatElapsed(turn.ms) : compact ? formatElapsed(compact.ms) : '';
  const occupancy = contextOccupancy(contextTokens, contextWindow);
  const before = compacting ? (transcript.compactionBefore ?? occupancy?.context) : compact?.before;
  const after = !phase ? compact?.after : undefined;
  const titleKey = phase ? 'chat.activity.' + phase.phase :
    turnFinished ? 'chat.activity.turn_complete' :
    compact?.aborted ? 'chat.activity.aborted' : 'chat.activity.complete';
  const context = compacting && before
    ? t('chat.activity.before') + ': ' + short(before) + ' → ' + t('chat.activity.pending')
    : finished && !turnFinished && before
      ? short(before) + ' → ' + (after != null ? short(after) : t('chat.activity.pending'))
      : occupancy
        ? t('chat.activity.occupancy', { used: short(occupancy.context),
          window: short(occupancy.window), pct: occupancy.pct.toFixed(1) })
        : '';

  return <Stack w="fill" h="hug" maxW={650} gap={0}>
    <Card size="sm">
      <Stack w="fill" h="hug" gap={1}>
        <Row w="fill" h="hug" gap={2} wrap>
          {phase ? <Spinner size={12} label={t(titleKey)} /> : (
            <Row w="hug" h="hug" role="status">
              <Badge variant={!turnFinished && compact?.aborted ? 'destructive' : 'secondary'}>{t(titleKey)}</Badge>
            </Row>
          )}
          <Spacer />
          {elapsed && <TypographySmall>{elapsed}</TypographySmall>}
        </Row>
        {context && <TypographyMuted>{context}</TypographyMuted>}
        {phase?.phase === 'prefill' && phase.promptRead &&
          <Row w="fill" h="hug" gap={2} role="group" aria-label={t('chat.activity.reading')}>
            <Stack h="hug" gap={0} grow minW={24}><Progress value={phase.promptRead.pct} /></Stack>
            <TypographySmall>{phase.promptRead.pct}% · {short(phase.promptRead.read)}/{short(phase.promptRead.total)}</TypographySmall>
          </Row>}
        {!compacting && occupancy && <Stack w="fill" h="hug" gap={0} role="group" aria-label={t('chat.activity.occupancy_hint')}>
          <Progress value={occupancy.pct} />
        </Stack>}
        <CollapsibleLine kind="aside" label={t('chat.activity.details')} about={t('chat.activity.details_about')}>
          <Stack w="fill" h="hug" gap={1}>
            {context && <TypographySmall>{context}</TypographySmall>}
            {elapsed && <TypographySmall>{t('chat.activity.elapsed')}: {elapsed}</TypographySmall>}
            {transcript.firstTokenAt && transcript.startedAt && phase &&
              <TypographySmall>{t('chat.activity.first_output')}: {formatElapsed(
                Math.max(0, transcript.firstTokenAt - transcript.startedAt))}</TypographySmall>}
            {phase?.phase === 'tool' && phase.tools?.length
              ? <TypographySmall>{t('chat.activity.tools')}: {phase.tools.join(', ')}</TypographySmall> : null}
            {phase?.phase === 'prefill' && phase.promptRead
              ? <TypographySmall>{t('chat.activity.reading')}: {number(phase.promptRead.read)} / {number(phase.promptRead.total)} {t('chat.status_context.tokens_short')}</TypographySmall> : null}
            {compacting && <TypographySmall>{t('chat.activity.compact_note')}</TypographySmall>}
            {finished && !turnFinished && after == null && <TypographySmall>{t('chat.activity.after_pending')}</TypographySmall>}
            {turnFinished && turn && <>
              {turn.firstTokenMs != null && <TypographySmall>{t('chat.activity.first_output')}: {formatElapsed(turn.firstTokenMs)}</TypographySmall>}
              {turn.output > 0 && <TypographySmall>{t('chat.activity.output')}: {number(turn.output)}</TypographySmall>}
              {turn.tpsApprox != null && <TypographySmall>{t('chat.activity.tps_approx')}: ≈{turn.tpsApprox} tok/s</TypographySmall>}
            </>}
            {occupancy && <TypographySmall>{t('chat.activity.occupancy_hint')}</TypographySmall>}
            {phase?.phase === 'waiting' && <TypographySmall>{t('chat.activity.waiting_note')}</TypographySmall>}
            {transcript.activityHistory?.length ? <>
              <TypographyMuted>{t('chat.activity.history')}</TypographyMuted>
              <ActivityHistory records={transcript.activityHistory} />
            </> : null}
          </Stack>
        </CollapsibleLine>
      </Stack>
    </Card>
  </Stack>;
}
