// Mission Control, above the chat grid: an objective split into steps, each
// sent to one of the open chats; when that chat's turn ends, its RESULT line
// closes the step. It talks to the chats through window events
// (vesper:chat-send out, vesper:chat-turn back; ChatView listens and tells).
// An agent team is a mission's steps by role (architect → builder → reviewer
// → tester); on autopilot each finished step hands the next one its chat,
// with what the earlier steps came to.
import { useEffect } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Progress } from '/ui/components/basics/progress/Progress.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyMuted, TypographySmall } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import { usePlace } from '../../../../place';
import { type Mission, newStep, nextStep, progress, resultOf, sharedFolders, soFar, STATUSES, type Step, teamSteps } from '../../scripts/chat/missions';
import { useMissions } from '../../scripts/chat/useMissions';

export interface DeckChat { id: string; title: string; folder: string | null }

export function MissionPanel({ chats }: { chats: DeckChat[] }) {
  const m = useMissions();
  const [openId, setOpenId] = usePlace('chat.mission.open', '', v => typeof v === 'string');
  const mission = m.missions?.find(x => x.id === openId) ?? m.missions?.[0] ?? null;
  const [auto, setAuto] = usePlace('chat.mission.auto', false, v => typeof v === 'boolean');
  const promptOf = (ms: Mission, all: Step[], s: Step) => {
    const before = soFar(all, s);
    return t('chat.mission.prompt', { title: ms.title || t('chat.mission.untitled'), objective: ms.objective || '—', n: all.indexOf(s) + 1, total: all.length, step: s.title })
      + (before ? `\n\n${t('chat.mission.so_far', { list: before })}` : '');
  };
  /** `s` marked as being worked on (with the rest of `all`) and sent to its chat. */
  const start = (ms: Mission, all: Step[], s: Step) => {
    m.save(ms.id, { steps: all.map(x => (x.id === s.id ? { ...x, status: 'doing', result: '' } : x)) });
    window.dispatchEvent(new CustomEvent('vesper:chat-send', { detail: { chatId: s.chat_id, text: promptOf(ms, all, s) } }));
  };
  // A chat's finished turn closes the step it was working on, with its RESULT; on autopilot the next one starts.
  useEffect(() => {
    const onTurn = (e: Event) => {
      const { chatId, text } = (e as CustomEvent).detail ?? {};
      for (const ms of m.missions ?? []) {
        if (!ms.steps.some(s => s.chat_id === chatId && s.status === 'doing')) continue;
        const closed = ms.steps.map(s => (s.chat_id === chatId && s.status === 'doing' ? { ...s, status: 'done' as const, result: resultOf(text ?? '') } : s));
        const next = auto ? nextStep(closed) : null;
        if (next && chats.some(c => c.id === next.chat_id)) start(ms, closed, next);
        else m.save(ms.id, { steps: closed });
      }
    };
    window.addEventListener('vesper:chat-turn', onTurn);
    return () => window.removeEventListener('vesper:chat-turn', onTurn);
  }, [m.missions, auto, chats]);
  if (!m.missions) return null;
  const steps = mission?.steps ?? [];
  const setSteps = (next: Step[]) => mission && m.save(mission.id, { steps: next });
  const change = (id: string, patch: Partial<Step>) => setSteps(steps.map(s => (s.id === id ? { ...s, ...patch } : s)));
  const send = (s: Step) => { if (mission && s.chat_id) start(mission, steps, s); };
  const toggleAuto = (on: boolean) => {
    setAuto(on);
    const next = on && mission ? nextStep(steps) : null;
    if (next && chats.some(c => c.id === next.chat_id)) send(next);
  };
  const p = progress(steps);
  const shared = sharedFolders(steps, id => chats.find(c => c.id === id)?.folder ?? null);
  const nameOf = (id: string) => chats.find(c => c.id === id)?.title ?? id;
  return (
    <Stack gap={2} className="vesper-mission">
      <Row gap={2} wrap>
        <TypographySmall>{t('chat.mission.title')}</TypographySmall>
        {m.missions.length > 0 && (
          <NativeSelect value={mission?.id ?? ''} aria-label={t('chat.mission.title')} onChange={(e: any) => setOpenId(e.currentTarget.value)}>
            {m.missions.map(x => <option key={x.id} value={x.id}>{x.title || t('chat.mission.untitled')}</option>)}
          </NativeSelect>
        )}
        <Button size="sm" icon="plus" onClick={async () => setOpenId((await m.create(t('chat.mission.untitled'))).id)}>{t('chat.mission.new')}</Button>
        {mission && <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chat.mission.delete')} onClick={() => m.remove(mission.id)} />}
        <Spacer />
        {mission && <Button size="sm" variant="ghost" icon="bot" title={t('chat.team.about')} onClick={() => setSteps([...steps, ...teamSteps(chats.map(c => c.id), role => t(`chat.team.${role}`))])}>{t('chat.team.assemble')}</Button>}
        {mission && <Row as="label" gap={1} title={t('chat.team.auto_about')}><Switch checked={auto} onCheckedChange={toggleAuto} /> {t('chat.team.auto')}</Row>}
        {mission && steps.length > 0 && <><Progress value={p.pct} className="vesper-mission-progress" /><TypographyMuted>{t('chat.mission.progress', p)}</TypographyMuted></>}
      </Row>
      {m.error && <Alert tone="err" icon="warning">{errorText(m.error)}</Alert>}
      {!mission ? (
        <Empty><EmptyHeader><EmptyMedia icon="productivity" /><EmptyTitle>{t('chat.mission.none')}</EmptyTitle><EmptyDescription>{t('chat.mission.none_hint')}</EmptyDescription></EmptyHeader></Empty>
      ) : (
        <Stack gap={1} key={mission.id}>
          <Input value={mission.title} aria-label={t('chat.mission.name')} placeholder={t('chat.mission.name')} onChange={(e: any) => m.save(mission.id, { title: e.currentTarget.value })} />
          <Textarea autoGrow maxRows={4} value={mission.objective} placeholder={t('chat.mission.objective')} aria-label={t('chat.mission.objective')}
            onChange={(e: any) => m.save(mission.id, { objective: e.currentTarget.value })} />
          <Row gap={2} wrap>
            <Button size="sm" variant="outline" icon="bot"
              disabled={!mission.objective.trim() || ['queued', 'running'].includes(mission.plan_status)}
              onClick={() => void m.plan(mission.id)}>{t('chat.mission.plan')}</Button>
            <Row as="label" gap={1} title={t('chat.mission.auto_plan_hint')}>
              <Switch checked={!!mission.auto_plan} onCheckedChange={on => void m.setAutoPlan(mission.id, on)} />
              {t('chat.mission.auto_plan')}
            </Row>
            {mission.plan_status && mission.plan_status !== 'idle' && <TypographyMuted>{t('chat.mission.plan_' + mission.plan_status)}</TypographyMuted>}
          </Row>
          {mission.plan_status === 'ready' && <TypographySmall>{mission.plan_result}</TypographySmall>}
          {mission.plan_status === 'blocked' && <Alert tone="warn" icon="warning">{errorText(mission.plan_result)}</Alert>}
          {shared.map(s => <Alert key={s.folder} tone="warn" icon="warning">{t('chat.mission.shared', { folder: s.folder, chats: s.chats.map(nameOf).join(', ') })}</Alert>)}
          {steps.map((s, i) => (
            <Stack key={s.id} gap={0} className={`vesper-mission-step is-${s.status}`}>
              <Row gap={1}>
                <TypographyMuted>{i + 1}</TypographyMuted>
                <Button size="sm" variant="outline" className="vesper-mission-status" title={t('chat.mission.status_hint')}
                  onClick={() => change(s.id, { status: STATUSES[(STATUSES.indexOf(s.status) + 1) % STATUSES.length] })}>{t(`chat.mission.status_${s.status}`)}</Button>
                <Input size="sm" value={s.title} placeholder={t('chat.mission.step_placeholder')} aria-label={t('chat.mission.step_placeholder')}
                  onChange={(e: any) => change(s.id, { title: e.currentTarget.value })} />
                <NativeSelect value={s.chat_id ?? ''} aria-label={t('chat.mission.chat')} onChange={(e: any) => change(s.id, { chat_id: e.currentTarget.value || null })}>
                  <option value="">{t('chat.mission.nobody')}</option>
                  {chats.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
                  {s.chat_id && !chats.some(c => c.id === s.chat_id) && <option value={s.chat_id}>{t('chat.mission.closed_chat')}</option>}
                </NativeSelect>
                <Button size="sm" icon="send" title={t('chat.mission.send_hint')} disabled={!s.chat_id || !chats.some(c => c.id === s.chat_id) || !s.title.trim() || s.status === 'doing'}
                  onClick={() => send(s)}>{t('chat.mission.send')}</Button>
                <Button iconOnly size="sm" variant="ghost" icon="close" title={t('chat.mission.remove_step')} onClick={() => setSteps(steps.filter(x => x.id !== s.id))} />
              </Row>
              {s.result && <TypographyMuted>{s.result}</TypographyMuted>}
            </Stack>
          ))}
          <Row><Button size="sm" variant="ghost" icon="plus" onClick={() => setSteps([...steps, newStep()])}>{t('chat.mission.add_step')}</Button></Row>
        </Stack>
      )}
    </Stack>
  );
}
