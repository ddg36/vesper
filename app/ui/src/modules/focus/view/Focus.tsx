// Focus tab (ADHD; "TDAH" for now): one thing now, big; three next, the rest
// out of sight; a sprint clock; a parking lot for ideas (Alt+I from anywhere,
// ParkIdea.tsx); today's wins. Everything lives in productivity (focus.ts).
import { useEffect, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Card } from '/ui/components/basics/card/Card.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyH2, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { useActive } from '../../../activity';
import { currentLang, errorText, t } from '../../../i18n';
import { lane, lanes, MAIN_LANE, saveLanes, switchLane } from '../../../place';
import { useProductivity } from '../../productivity/scripts/productivity';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { SPRINT_KEY, clock, current, doneToday, forEnergy, heat, HYPERFOCUS, IDEA_TAG, left, LOG_TAG, NEXT_SHOWN, nextRun, parked, SPRINTS, streak, timeFactor, upcoming, welcomeBack, fromCaptures, DISC_KEY, inLane, LANE_TASKS_KEY, LOOKS, nextUnlock, SPRINTS_DONE_KEY, unlocked } from '../scripts/focus';
import './sprint.css';
import { chime, noiseOn, setNoise, setSound, soundOn, startNoise, stopNoise } from './chime';
import { IdeaInbox } from './IdeaInbox';
import { type Note, PiNote } from './PiNote';
import './focus.css';

const RUN_KEY = 'vesper.focus.run';
const ENERGY_KEY = 'vesper.focus.energy';
const LEFT_KEY = 'vesper.focus.left';
const ESTIMATES_KEY = 'vesper.focus.estimates';
const TIMES_KEY = 'vesper.focus.times';
const WAVED_KEY = 'vesper.focus.captures_waved';
type Sprint = { endsAt: number; minutes: number; task?: string } | null;
type Left = { id: string; title: string; at: number } | null;
const read = <T,>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* this visit only */ } };
const recall = (): Sprint => read<Sprint>(SPRINT_KEY, null);
/** What the form's field holds as it is sent (a paste + Enter can beat the state). */
const typed = (e: Event) => ((e.currentTarget as HTMLFormElement).querySelector('input')?.value ?? '').trim();
const keep = (s: Sprint) => { try { s ? localStorage.setItem(SPRINT_KEY, JSON.stringify(s)) : localStorage.removeItem(SPRINT_KEY); } catch { /* this visit only */ } };

export function Focus() {
  const p = useProductivity();
  // Multifocus: this lane's tasks only; a task made here stays in this lane.
  const [placed, setPlaced] = useState<Record<string, string>>(() => read(LANE_TASKS_KEY, {}));
  const mine = inLane(p.tasks, placed, lane);
  const addHere: typeof p.addTask = (...args) => p.addTask(...args).then((r: any) => {
    if (r?.id && lane !== MAIN_LANE) { const next = { ...read<Record<string, string>>(LANE_TASKS_KEY, {}), [r.id]: lane }; write(LANE_TASKS_KEY, next); setPlaced(next); }
    return r;
  });
  const [laneList, setLaneList] = useState(lanes);
  const [newLane, setNewLane] = useState<string | null>(null);
  const now = current(mine);
  // This device's energy today reorders what comes next (low: the small ones first).
  const [energy, setEnergy] = useState<'high' | 'low'>(() => read(ENERGY_KEY, 'high'));
  const next = forEnergy(upcoming(mine), energy);
  const ideas = parked(p.clips);
  const wins = doneToday(p.tasks);
  const days = heat(p.tasks);
  const inARow = streak(p.tasks);
  // Three sprints in a row: a pause, said kindly.
  const [tired, setTired] = useState(false);
  // "Done": a small celebration on the card.
  const [cheer, setCheer] = useState(false);
  // The coach (the local model): the first step of the task in hand, or the task in steps.
  const [first, setFirst] = useState<{ id: string; text: string } | null>(null);
  const [coaching, setCoaching] = useState<'steps' | 'first' | null>(null);
  const [coachError, setCoachError] = useState('');
  const ask = (kind: 'steps' | 'first') => {
    if (!now) return;
    setCoaching(kind); setCoachError('');
    p.coach(now.id, kind)
      .then(r => { if (kind === 'first') setFirst({ id: now.id, text: r.steps[0] ?? '' }); })
      .catch((e: any) => setCoachError(e?.code ?? String(e)))
      .finally(() => setCoaching(null));
  };
  const [allNext, setAllNext] = useState(false);
  const [newTask, setNewTask] = useState('');
  const [idea, setIdea] = useState('');
  const [inbox, setInbox] = useState(false);
  // Estimated vs real: a guess in minutes when a task is in hand, compared when it is done.
  const [estimates, setEstimates] = useState<Record<string, { estimate: number; startedAt: number }>>(() => read(ESTIMATES_KEY, {}));
  const factor = timeFactor(read(TIMES_KEY, []));
  // Soft landing: a finished task asks what was done and what is left (a log, and the rest as a task).
  const [landing, setLanding] = useState<{ title: string } | null>(null);
  const [sound, setSoundState] = useState(soundOn);
  const [noise, setNoiseState] = useState(noiseOn);
  // Unlockables: finished sprints open new looks for the sprint's disc.
  const sprintsDone = read<number>(SPRINTS_DONE_KEY, 0);
  const [look, setLook] = useState<string>(() => read<string>(DISC_KEY, 'classic'));
  const coming = nextUnlock(sprintsDone);
  const toggleNoise = () => { setNoise(!noise); setNoiseState(!noise); if (noise) stopNoise(); else if (sprint) startNoise(); };
  // What the browser caught lately, as tasks to be (a capture waved off stays off on this device).
  const [waved, setWaved] = useState<string[]>(() => read(WAVED_KEY, []));
  const suggested = fromCaptures(p.captures.filter(c => !waved.includes(c.id)), p.tasks);
  const wave = (id: string) => { const next = [...waved, id].slice(-100); setWaved(next); write(WAVED_KEY, next); };
  // The local model on the lists: parked ideas grouped by theme, the week's wins told kindly.
  const [note, setNote] = useState<Note | null>(null);
  const askPi = (kind: 'ideas' | 'week') => {
    const title = t(kind === 'ideas' ? 'focus.ideas_grouped' : 'focus.week_report'), page = kind === 'ideas' ? 'ideas' : 'week';
    setNote({ title, page, status: 'loading' });
    (kind === 'ideas' ? p.groupIdeas(currentLang()) : p.weeklyReport(currentLang()))
      .then(r => setNote({ title, page, status: 'done', text: r.text }), (e: any) => setNote({ title, page, status: 'error', code: e?.code ?? String(e) }));
  };
  // Back after a while away: the task you were on, one click from going on.
  const [away, setAway] = useState<Left>(() => read<Left>(LEFT_KEY, null));
  const leave = (task: { id: string; title: string } | null) => { if (task) write(LEFT_KEY, { id: task.id, title: task.title, at: Date.now() }); };
  const back = () => { setAway(null); write(LEFT_KEY, null); };

  // The sprint: its end is kept (this device), so it survives a reload.
  const [sprint, setSprint] = useState<Sprint>(recall);
  const [minutes, setMinutes] = useState<number>(25);
  const [, tick] = useState(0);
  const active = useActive();
  const ms = left(sprint?.endsAt ?? null);
  useEffect(() => {
    if (!sprint || !active) return;
    const timer = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(timer);
  }, [sprint, active]);
  useEffect(() => {
    if (ms !== 0 || !sprint) return;
    const run = nextRun(read(RUN_KEY, null), sprint.endsAt - sprint.minutes * 60_000, Date.now());
    write(RUN_KEY, run);
    if (run.count >= HYPERFOCUS) setTired(true);
    setSprint(null); keep(null);
    leave(now);
    try { new Notification(t('focus.sprint_over'), { body: now?.title ?? '' }); } catch { /* no notifications here */ }
  }, [ms]);
  const start = () => { const s = { endsAt: Date.now() + minutes * 60_000, minutes, task: now?.title }; setSprint(s); keep(s); back(); };
  const stop = () => { setSprint(null); keep(null); leave(now); };

  // One thing at a time: starting a task puts the one in hand back.
  const begin = async (id: string) => {
    back();
    if (now && now.id !== id) await p.setTask(now.id, { status: 'open' });
    await p.setTask(id, { status: 'doing' });
  };
  const estimate = (id: string, minutes: number) => {
    const next = { ...estimates, [id]: { estimate: minutes, startedAt: estimates[id]?.startedAt ?? Date.now() } };
    setEstimates(next); write(ESTIMATES_KEY, next);
  };
  const finish = async () => {
    if (!now) return;
    await p.setTask(now.id, { status: 'done' });
    chime('done');
    setCheer(true);
    setTimeout(() => setCheer(false), 900);
    const guess = estimates[now.id];
    if (guess) {
      write(TIMES_KEY, [...read<{ estimate: number; real: number }[]>(TIMES_KEY, []), { estimate: guess.estimate, real: (Date.now() - guess.startedAt) / 60_000 }].slice(-40));
      const { [now.id]: _, ...rest } = estimates;
      setEstimates(rest); write(ESTIMATES_KEY, rest);
    }
    setLanding({ title: now.title });
    if (next[0]) await p.setTask(next[0].id, { status: 'doing' });
  };
  const land = (did: string, rest: string) => {
    if (landing && (did || rest)) p.addClip([`✓ ${landing.title}`, did, rest && `${t('focus.landing_left')}: ${rest}`].filter(Boolean).join('\n'), [LOG_TAG]);
    if (rest) addHere(rest.slice(0, 300), 'normal');
    setLanding(null);
  };

  return (
    <Stack gap={4} className="vesper-focus">
      <Row gap={1} wrap className="vesper-focus-lanes" role="tablist" aria-label={t('focus.lanes')}>
        {laneList.map(l => (
          <Row key={l} gap={0}>
            <Button size="sm" role="tab" aria-selected={l === lane} variant={l === lane ? 'outline' : 'ghost'} onClick={() => switchLane(l)}>{l === MAIN_LANE ? t('focus.lane_main') : l}</Button>
            {l !== MAIN_LANE && l !== lane && <Button iconOnly size="xs" variant="ghost" icon="close" title={t('focus.lane_remove')} onClick={() => { const list = laneList.filter(x => x !== l); saveLanes(list); setLaneList(list); }} />}
          </Row>
        ))}
        {newLane === null
          ? <Button iconOnly size="sm" variant="ghost" icon="plus" title={t('focus.lane_add')} onClick={() => setNewLane('')} />
          : <form onSubmit={e => { e.preventDefault(); const name = typed(e).replace(/[^\p{L}\p{N} _-]/gu, '').slice(0, 24); if (name && !laneList.includes(name)) { const list = [...laneList, name]; saveLanes(list); setLaneList(list); } setNewLane(null); }}>
            <Input size="sm" autoFocus value={newLane} placeholder={t('focus.lane_name')} aria-label={t('focus.lane_name')} onInput={(e: any) => setNewLane(e.currentTarget.value)} onBlur={() => setNewLane(null)} />
          </form>}
        <TypographyMuted className="vesper-focus-hint">{t('focus.lanes_hint')}</TypographyMuted>
      </Row>
      {p.error && <TypographyMuted>{errorText(p.error)}</TypographyMuted>}

      {now && away?.id === now.id && welcomeBack(away, !!sprint) && (
        <Alert tone="ok" icon="history" onDismiss={back}>
          <Row gap={2} wrap>{t('focus.welcome_back', { title: away!.title })}<Button size="sm" icon="play" onClick={() => { back(); start(); }}>{t('focus.welcome_resume')}</Button></Row>
        </Alert>
      )}
      {note && <PiNote note={note} onClose={() => setNote(null)} />}
      {landing && (
        <Card className="vesper-focus-landing">
          <form onSubmit={e => { e.preventDefault(); const [did, rest] = [...(e.currentTarget as HTMLFormElement).querySelectorAll('input')].map(i => i.value.trim()); land(did, rest); }}>
            <Stack gap={2}>
              <TypographyMuted>{t('focus.landing_title', { title: landing.title })}</TypographyMuted>
              <Input size="sm" placeholder={t('focus.landing_did')} aria-label={t('focus.landing_did')} autoFocus />
              <Input size="sm" placeholder={t('focus.landing_rest')} aria-label={t('focus.landing_rest')} />
              <Row gap={2}><Spacer /><Button size="sm" variant="ghost" onClick={() => setLanding(null)}>{t('focus.landing_skip')}</Button><Button size="sm" type="submit" icon="check">{t('focus.landing_save')}</Button></Row>
            </Stack>
          </form>
        </Card>
      )}
      {tired && <Alert tone="ok" icon="clock" onDismiss={() => { setTired(false); write(RUN_KEY, null); }}>{t('focus.hyperfocus', { count: HYPERFOCUS })}</Alert>}
      <Card className={['vesper-focus-now', sprint && 'is-sprinting', cheer && 'is-cheering'].filter(Boolean).join(' ')}>
        <Stack gap={3}>
          <TypographyMuted>{t('focus.now')}</TypographyMuted>
          {now
            ? <div class="vesper-focus-now-title"><TypographyH2>{now.title}</TypographyH2></div>
            : <TypographyMuted>{next[0] ? t('focus.pick_one') : t('focus.empty')}</TypographyMuted>}
          {now && (
            <Row as="label" gap={2} className="vesper-focus-estimate">
              {t('focus.estimate')}
              <Input size="sm" type="number" min={1} max={600} value={estimates[now.id]?.estimate ?? ''} placeholder="25"
                onChange={(e: any) => { const n = Number(e.currentTarget.value); if (n > 0) estimate(now.id, Math.round(n)); }} />
              {factor !== null && <TypographyMuted>{t('focus.time_factor_hint', { factor: factor.toFixed(1) })}</TypographyMuted>}
            </Row>
          )}
          {now && first?.id === now.id && first.text && <div class="vesper-focus-first">{t('focus.first_step')} <strong>{first.text}</strong></div>}
          {coachError && <TypographyMuted>{errorText(coachError)}</TypographyMuted>}
          <Row gap={2} wrap>
            {now && <Button icon="check" onClick={() => finish()}>{t('focus.done')}</Button>}
            {now && <Button variant="ghost" icon="pause" onClick={() => p.setTask(now.id, { status: 'open' })}>{t('focus.later')}</Button>}
            {now && <Button variant="ghost" icon="play" disabled={!!coaching} onClick={() => ask('first')}>{coaching === 'first' ? t('focus.thinking') : t('focus.first_step_ask')}</Button>}
            {now && <Button variant="ghost" icon="split" disabled={!!coaching} onClick={() => ask('steps')}>{coaching === 'steps' ? t('focus.thinking') : t('focus.steps_ask')}</Button>}
            {!now && next[0] && <Button icon="play" onClick={() => begin(next[0].id)}>{t('focus.start_with', { title: next[0].title })}</Button>}
            <Spacer />
            {sprint
              ? <>
                <span class="vesper-focus-clock">{clock(ms ?? 0)}</span>
                <Button variant="ghost" icon="square" onClick={stop}>{t('focus.sprint_stop')}</Button>
              </>
              : <>
                <ToggleGroup value={String(minutes)} onValueChange={(v: string | null) => v && setMinutes(Number(v))}>
                  {SPRINTS.map(m => <ToggleGroupItem key={m} value={String(m)}>{m}′</ToggleGroupItem>)}
                </ToggleGroup>
                <Button variant="outline" icon="clock" onClick={start}>{t('focus.sprint_start')}</Button>
              </>}
          </Row>
          {sprint && <Progress value={100 - ((ms ?? 0) / (sprint.minutes * 60_000)) * 100} />}
        </Stack>
      </Card>

      <Row gap={4} align="start" wrap className="vesper-focus-columns">
        <Stack gap={2} grow minW={280} className="vesper-focus-col">
          <Row gap={2}>
            <TypographyMuted>{t('focus.next')}</TypographyMuted><Spacer />
            <ToggleGroup className="is-compact" value={energy} onValueChange={(v: string | null) => { if (v === 'high' || v === 'low') { setEnergy(v); write(ENERGY_KEY, v); } }}>
              <ToggleGroupItem value="high" icon="spark" title={t('focus.energy_high_title')} />
              <ToggleGroupItem value="low" icon="moon" title={t('focus.energy_low_title')} />
            </ToggleGroup>
            {next.length > 0 && <Badge variant="outline">{next.length}</Badge>}
          </Row>
          {(allNext ? next : next.slice(0, NEXT_SHOWN)).map(task => (
            <Row key={task.id} gap={2} className="vesper-focus-item">
              {task.priority === 'high' && <Badge variant="red">!</Badge>}
              <span class="vesper-focus-item-title">{task.title}</span>
              <Spacer />
              <Button iconOnly size="sm" variant="ghost" icon="play" title={t('focus.start')} onClick={() => begin(task.id)} />
            </Row>
          ))}
          {next.length > NEXT_SHOWN && (
            <Button size="sm" variant="ghost" onClick={() => setAllNext(a => !a)}>{allNext ? t('focus.hide_rest') : t('focus.show_rest', { count: next.length - NEXT_SHOWN })}</Button>
          )}
          {suggested.length > 0 && <TypographyMuted>{t('focus.from_captures')}</TypographyMuted>}
          {suggested.map(c => (
            <Row key={c.id} gap={2} className="vesper-focus-item is-capture">
              <span class="vesper-focus-item-title" title={c.url ?? ''}>{c.title || c.url}</span>
              <Spacer />
              <Button iconOnly size="sm" variant="ghost" icon="plus" title={t('focus.capture_to_task')} onClick={() => addHere((c.title || c.url || c.kind).slice(0, 300), 'normal', '', c.url ?? undefined, c.id)} />
              <Button iconOnly size="sm" variant="ghost" icon="close" title={t('focus.capture_wave')} onClick={() => wave(c.id)} />
            </Row>
          ))}
          <form onSubmit={e => { e.preventDefault(); const title = typed(e); if (title) addHere(title, 'normal'); setNewTask(''); }}>
            <Input size="sm" value={newTask} placeholder={t('focus.add_task')} aria-label={t('focus.add_task')} onInput={(e: any) => setNewTask(e.currentTarget.value)} />
          </form>
        </Stack>

        <Stack gap={2} grow minW={280} className="vesper-focus-col">
          <Row gap={2}>
            <TypographyMuted>{t('focus.parking')}</TypographyMuted><Spacer />
            {ideas.length > 1 && !inbox && <Button size="sm" variant="ghost" icon="inbox" onClick={() => setInbox(true)}>{t('focus.inbox_open', { count: ideas.length })}</Button>}
            {ideas.length > 1 && !inbox && <Button iconOnly size="sm" variant="ghost" icon="sparkles" title={t('focus.ideas_group')} onClick={() => askPi('ideas')} />}
            <TypographyMuted className="vesper-focus-hint">Alt+I</TypographyMuted>
          </Row>
          {inbox && <IdeaInbox ideas={ideas} onClose={() => setInbox(false)}
            onYes={c => { addHere(c.content.slice(0, 300), 'normal'); p.removeClip(c.id); }} onNo={c => p.removeClip(c.id)} />}
          <form onSubmit={e => { e.preventDefault(); const text = typed(e); if (text) p.addClip(text, [IDEA_TAG]); setIdea(''); }}>
            <Input size="sm" value={idea} placeholder={t('focus.park_placeholder')} aria-label={t('focus.parking')} onInput={(e: any) => setIdea(e.currentTarget.value)} />
          </form>
          {!inbox && ideas.map(c => (
            <Row key={c.id} gap={2} className="vesper-focus-item">
              <span class="vesper-focus-item-title">{c.content}</span>
              <Spacer />
              <Button iconOnly size="sm" variant="ghost" icon="check" title={t('focus.idea_to_task')} onClick={() => { addHere(c.content.slice(0, 300), 'normal'); p.removeClip(c.id); }} />
              <Button iconOnly size="sm" variant="ghost" icon="close" title={t('focus.idea_drop')} onClick={() => p.removeClip(c.id)} />
            </Row>
          ))}
          {!ideas.length && <TypographyMuted>{t('focus.parking_empty')}</TypographyMuted>}
        </Stack>

        <Stack gap={2} w={240} className="vesper-focus-col vesper-focus-wins">
          <Row gap={2}>
            <TypographyMuted>{t('focus.wins', { count: wins.length })}{inARow > 1 ? ` · ${t('focus.streak', { count: inARow })}` : ''}</TypographyMuted>
            <Spacer />
            <Button iconOnly size="sm" variant="ghost" icon="chart" title={t('focus.week_report')} onClick={() => askPi('week')} />
            <Button iconOnly size="sm" variant={noise ? 'outline' : 'ghost'} icon="wave" title={t(noise ? 'focus.noise_off' : 'focus.noise_on')} onClick={toggleNoise} />
            <Button iconOnly size="sm" variant="ghost" icon={sound ? 'volume' : 'minus'} title={t(sound ? 'focus.sound_off' : 'focus.sound_on')}
              onClick={() => { setSound(!sound); setSoundState(!sound); if (!sound) chime('done'); }} />
          </Row>
          {factor !== null && <TypographyMuted>{t('focus.time_factor', { factor: factor.toFixed(1) })}</TypographyMuted>}
          <Row gap={1} className="vesper-focus-looks" title={coming ? t('focus.unlock_next', { n: coming.at - sprintsDone }) : t('focus.unlock_all')}>
            {LOOKS.map(l => {
              const open = unlocked(sprintsDone).includes(l.look);
              return (
                <button key={l.look} type="button" disabled={!open} aria-pressed={look === l.look} title={open ? t(`focus.look_${l.look}`) : t('focus.look_locked', { at: l.at })}
                  class={`vesper-focus-look${look === l.look ? ' is-on' : ''}`} onClick={() => { setLook(l.look); write(DISC_KEY, l.look); }}>
                  <span class={`vesper-sprint-disc is-${l.look}`} style={{ '--vesper-sprint-left': '250deg' }} />
                </button>
              );
            })}
            <TypographyMuted>{coming ? t('focus.unlock_next', { n: coming.at - sprintsDone }) : t('focus.unlock_all')}</TypographyMuted>
          </Row>
          <div class="vesper-focus-heat" role="img" aria-label={t('focus.heat_label')}>
            {days.map(d => <i key={d.day} data-level={Math.min(d.count, 4)} title={`${new Date(d.day).toLocaleDateString()}: ${d.count}`} />)}
          </div>
          {wins.map(task => <Row key={task.id} gap={2} className="vesper-focus-item is-done"><span>✓</span><span class="vesper-focus-item-title">{task.title}</span></Row>)}
        </Stack>
      </Row>
    </Stack>
  );
}
