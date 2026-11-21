// The sprint seen from every tab: a small disc in the footer that drains (no
// numbers, for time blindness; they are in its tooltip), and the tunnel: the
// navbar steps back while a sprint runs. Reads the sprint Focus keeps. It is
// also a quiet companion: a check-in now and then ("still on X?"), a kind
// word when tabs start flying, a breath while it runs and a small cheer at the end.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { t } from '../../../i18n';
import { navigate } from '../../../navigate';
import { lane, MAIN_LANE } from '../../../place';
import { checkInDue, clock, DISC_KEY, hops, left, SPRINT_KEY, SPRINTS_DONE_KEY } from '../scripts/focus';
import { chime, noiseOn, startNoise, stopNoise } from './chime';
import './sprint.css';

type Sprint = { endsAt: number; minutes: number; task?: string } | null;
const look = () => { try { return localStorage.getItem(DISC_KEY) ?? 'classic'; } catch { return 'classic'; } };
const CHEER_MS = 2400;
/** A note nobody answers goes away by itself. */
const NOTE_MS = 60_000;

export function SprintDisc() {
  const [sprint, setSprint] = useState<Sprint>(null);
  const [note, setNote] = useState<'check' | 'hops' | null>(null);
  const lastCheck = useRef(0);
  const switches = useRef<number[]>([]);
  const wasOn = useRef(false);
  useEffect(() => {
    const look = () => { try { setSprint(JSON.parse(localStorage.getItem(SPRINT_KEY) ?? 'null')); } catch { setSprint(null); } };
    look();
    const timer = setInterval(look, 1000);
    return () => clearInterval(timer);
  }, []);
  const ms = left(sprint?.endsAt ?? null);
  const on = !!sprint && !!ms;
  useEffect(() => {
    document.documentElement.toggleAttribute('data-focus-tunnel', on);
    if (on && noiseOn()) startNoise();
    else if (!on) stopNoise();
  }, [on]);
  // The end, when the time ran out (not a stop): a chime and the skin's small cheer.
  useEffect(() => {
    if (on) { if (!wasOn.current) lastCheck.current = Date.now(); wasOn.current = true; return; }
    if (wasOn.current && sprint && ms === 0) {
      chime('end');
      try { localStorage.setItem(SPRINTS_DONE_KEY, String(Number(localStorage.getItem(SPRINTS_DONE_KEY) ?? 0) + 1)); } catch { /* this visit only */ }
      document.documentElement.setAttribute('data-focus-cheer', '');
      setTimeout(() => document.documentElement.removeAttribute('data-focus-cheer'), CHEER_MS);
    }
    wasOn.current = false;
    setNote(null);
  }, [on]);
  // Body doubling: every so often, a gentle "still on it?".
  useEffect(() => {
    if (on && !note && checkInDue(lastCheck.current)) setNote('check');
  }, [on, ms && Math.floor(ms / 30_000)]);
  // Tab hopping during a sprint: a mirror, never a scolding.
  useEffect(() => {
    const onTab = () => {
      if (!wasOn.current) return;
      const seen = hops([...switches.current, Date.now()]);
      switches.current = seen.hopping ? [] : seen.times;
      if (seen.hopping) setNote('hops');
    };
    window.addEventListener('vesper:tab', onTab);
    return () => window.removeEventListener('vesper:tab', onTab);
  }, []);
  useEffect(() => {
    if (!note) return;
    const timer = setTimeout(() => { lastCheck.current = Date.now(); setNote(null); }, NOTE_MS);
    return () => clearTimeout(timer);
  }, [note]);
  if (!on) return null;
  const share = ms! / (sprint!.minutes * 60_000);
  const answer = (drifted: boolean) => {
    lastCheck.current = Date.now();
    setNote(null);
    if (drifted) navigate({ view: 'focus' });
  };
  return (
    <Row as="span" gap={0} className="vesper-sprint">
      {note && (
        <Row as="span" gap={1} align="center" className="vesper-sprint-note" role="status">
          <span>{note === 'check' ? t('focus.check_in', { task: sprint!.task || t('focus.check_in_task') }) : t('focus.hopping')}</span>
          <Button size="xs" variant="ghost" onClick={() => answer(false)}>{t(note === 'check' ? 'focus.check_in_yes' : 'focus.hopping_ok')}</Button>
          <Button size="xs" variant="ghost" onClick={() => answer(true)}>{t('focus.check_in_drifted')}</Button>
        </Row>
      )}
      <button type="button" class={`vesper-sprint-disc is-${look()}`} style={{ '--vesper-sprint-left': `${Math.round(share * 360)}deg` }}
        title={t('focus.disc_title', { left: clock(ms!) })} aria-label={t('focus.disc_title', { left: clock(ms!) })} onClick={() => navigate({ view: 'focus' })} />
    </Row>
  );
}

/** The lane this window is in (Focus's multifocus), when it is not the main one. */
export function LaneBadge() {
  if (lane === MAIN_LANE) return null;
  return <Badge variant="outline" title={t('focus.lanes')} onClick={() => navigate({ view: 'focus' })}>{lane}</Badge>;
}
