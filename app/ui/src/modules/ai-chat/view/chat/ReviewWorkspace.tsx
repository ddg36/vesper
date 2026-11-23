// Code review workspace: the Review side of the Characters/Review toggle.
// It reads a chat's checkpoints (one per file save, plus restores), shows
// what each moment changed, runs the local model's review of a change and
// keeps this session's reviews. Permanent history, the reviewer's own model
// (never the writer's) and the review focus arrive with the Rust pass.
import { useEffect, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { currentLang, errorText, t } from '../../../../i18n';
import { type Change, type Checkpoint, momentOf, parseDiff } from '../../scripts/chat/checkpoints';
import { type ChatSummary } from '../../scripts/chat/useChats';
import { SplitDiff } from './RestoreDialog';
import { title } from './ChatList';
import { isLgtm, type Review } from './ReviewCard';

export type ReviewSection = 'review-overview' | 'review-time' | 'review-audit' | 'review-history' | 'review-settings';

export interface ReviewInput {
  chats: ChatSummary[];
  current: string | null;
  saveDraft: (id: string, draft: string) => Promise<unknown>;
}

interface SessionEntry { at: number; chat: string; moment: string; review: Review }

function ReviewResult({ review, onSend }: { review: Review; onSend: (text: string) => void }) {
  const ok = review.status === 'done' && isLgtm(review.text);
  const failed = review.status === 'error';
  return (
    <Stack gap={1} minW={0}>
      {review.status === 'loading' && <Spinner size={14} label={t('chat.review_reading')} />}
      {ok && <Row gap={1} wrap><strong>✓ LGTM</strong><TypographyMuted>{t('chat.review_lgtm')}</TypographyMuted></Row>}
      {failed && <TypographyMuted title={errorText(review.code)}>{t('chat.review_unavailable')}</TypographyMuted>}
      {review.status === 'done' && !ok && (
        <>
          <Markdown text={review.text} />
          <Row gap={2}><Spacer /><Button size="sm" variant="outline" icon="send" onClick={() => onSend(review.text)}>{t('chat.review_send')}</Button></Row>
        </>
      )}
    </Stack>
  );
}

export function ReviewWorkspace({ section, review, onOpenChat, onSection }: {
  section: ReviewSection;
  review: ReviewInput;
  onOpenChat: (id: string) => void;
  onSection: (s: ReviewSection) => void;
}) {
  const [chatId, setChatId] = useState<string | null>(review.current ?? review.chats[0]?.id ?? null);
  const [list, setList] = useState<Checkpoint[]>([]);
  const [log, setLog] = useState<SessionEntry[]>([]);
  const [target, setTarget] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [diff, setDiff] = useState<{ id: string; text: string } | null>(null);
  const [changes, setChanges] = useState<Change[] | null>(null);
  const [result, setResult] = useState<Review | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [auto, setAuto] = useState(() => { try { return localStorage.getItem('vesper.chat.review') !== 'off'; } catch { return true; } });

  // A chat opened while the workspace was empty: follow it.
  useEffect(() => { if (!chatId && review.current) setChatId(review.current); }, [review.current, chatId]);

  // Every checkpoint is a moment that changed files (a tool save or a restore).
  const moments = [...list].sort((a, b) => a.at - b.at);
  const lastMoment = moments.length ? moments[moments.length - 1] : null;
  const latest = chatId ? [...log].reverse().find(e => e.chat === chatId) ?? null : null;

  useEffect(() => {
    setList([]); setDiff(null); setChanges(null); setTarget(null); setActive(null); setResult(null);
    if (!chatId) return;
    api<Checkpoint[]>(`/ai-chat/chats/${encodeURIComponent(chatId)}/checkpoints`).then(setList, () => setList([]));
  }, [chatId]);

  // The files the latest change touched (the overview's quick look).
  useEffect(() => {
    if (!chatId || !lastMoment) { setChanges(null); return; }
    api<Change[]>(`/ai-chat/chats/${encodeURIComponent(chatId)}/checkpoints/${lastMoment.id}/changes`).then(setChanges, () => setChanges(null));
  }, [chatId, lastMoment?.id]);

  const sendToPi = async (text: string) => {
    if (!chatId) return;
    try {
      // No direct send outside the chat's lane yet: prefill the composer and open the chat.
      await review.saveDraft(chatId, `${t('chat.review_prompt')}\n\n${text}`);
      onOpenChat(chatId);
    } catch (e: any) { setNotice(errorText(e?.code ?? e?.message ?? String(e))); }
  };

  const runReview = async (id: string | null) => {
    if (!chatId || !id || busy) return;
    setBusy(true); setResult({ status: 'loading' });
    try {
      const r = await api<{ review: string; empty?: boolean }>(`/ai-chat/chats/${encodeURIComponent(chatId)}/checkpoints/${id}/review`, { lang: currentLang(), tool_checkpoints: [] }, 'POST');
      const done: Review = { status: 'done', text: r.review };
      setResult(done);
      setLog(l => [...l, { at: Date.now(), chat: chatId, moment: id, review: done }]);
    } catch (e: any) {
      setResult({ status: 'error', code: e?.code ?? String(e) });
    } finally { setBusy(false); }
  };

  const selectMoment = (c: Checkpoint) => {
    if (!chatId) return;
    setActive(c.id);
    // Every moment has its own diff: what this save (or restore) changed.
    const url = `/ai-chat/chats/${encodeURIComponent(chatId)}/checkpoints/${c.id}/diff`;
    api<{ diff: string }>(url).then(r => setDiff({ id: c.id, text: r.diff }), () => setDiff({ id: c.id, text: '' }));
  };

  const header = (
    <Row gap={2} wrap w="fill" minW={0}>
      <NativeSelect value={chatId ?? ''} aria-label={t('chat.review_chat')} onChange={e => setChatId(e.currentTarget.value)}>
        {review.chats.map(c => <option key={c.id} value={c.id}>{title(c)}</option>)}
      </NativeSelect>
      {chatId && <Button size="sm" variant="ghost" icon="externalLink" title={t('chat.review_open_chat')} onClick={() => onOpenChat(chatId)}>{t('chat.review_open_chat')}</Button>}
      <Spacer />
      {notice && <TypographyMuted title={notice}>{t('chat.review_unavailable')}</TypographyMuted>}
    </Row>
  );

  // What this mode is for: the guide that answers "what can I do here?".
  const about = [
    t('chat.review_about'),
    '',
    `* ${t('chat.review_b_time')}`,
    `* ${t('chat.review_b_audit')}`,
    `* ${t('chat.review_b_send')}`,
    `* ${t('chat.review_b_history')}`,
  ].join('\n');

  const overview = (
    <Stack gap={3} minW={0}>
      <Markdown text={about} />
      {!chatId ? <TypographyMuted>{t('chat.review_no_chat')}</TypographyMuted>
        : !list.length ? <TypographyMuted>{t('chat.review_empty_hint')}</TypographyMuted>
          : <Stack gap={3} minW={0}>
            <TypographyMuted>{t('chat.review_stats', { n: moments.length })}</TypographyMuted>
            {lastMoment && (
              <Stack gap={1} minW={0}>
                <TypographyMuted>{t('chat.review_last_turn_files')}</TypographyMuted>
                {changes?.map(c => <Row key={c.path} gap={1} wrap><TypographyMuted>{c.path}</TypographyMuted><TypographyMuted title={c.status}>· {c.status}</TypographyMuted></Row>)}
                {!changes && <Spinner size={12} />}
              </Stack>
            )}
            <Row gap={2}>
              <Button variant="primary" icon="search" disabled={!lastMoment || busy} onClick={() => { setTarget(lastMoment?.id ?? null); onSection('review-audit'); }}>{t('chat.review_cta')}</Button>
            </Row>
            {latest && (
              <Stack gap={1} minW={0}>
                <TypographyMuted>{t('chat.review_latest', { time: new Date(latest.at).toLocaleString() })}</TypographyMuted>
                <ReviewResult review={latest.review} onSend={sendToPi} />
              </Stack>
            )}
          </Stack>}
    </Stack>
  );

  const time = (
    <Stack gap={2} minW={0} h="fill">
      <TypographyMuted>{t('chat.review_time_hint')}</TypographyMuted>
      <div className="vesper-chat-review-tm" h="fill">
      <Stack gap={1} className="vesper-chat-review-tm-list" overflow="scroll-y" minW={0}>
        {[...list].sort((a, b) => b.at - a.at).map(c => (
          <Button key={c.id} size="sm" variant={active === c.id ? 'secondary' : 'ghost'} className="vesper-chat-review-tm-item"
            title={`${new Date(c.at).toLocaleString()} · ${momentOf(c).text}`} onClick={() => selectMoment(c)}>
            {new Date(c.at).toLocaleTimeString()} · {momentOf(c).text}
          </Button>
        ))}
        {!list.length && <TypographyMuted>{t('chat.time_empty')}</TypographyMuted>}
      </Stack>
      <Stack gap={1} className="vesper-chat-review-tm-diff" overflow="scroll-y" minW={0}>
        {!active ? <TypographyMuted>{t('chat.review_tm_pick')}</TypographyMuted>
          : diff?.id !== active ? <Spinner size={16} />
            : diff.text ? <SplitDiff files={parseDiff(diff.text)} /> : <TypographyMuted>{t('chat.restore_nothing')}</TypographyMuted>}
      </Stack>
      </div>
    </Stack>
  );

  const audit = (
    <Stack gap={3} minW={0}>
      <TypographyMuted>{t('chat.review_audit_hint')}</TypographyMuted>
      <Row gap={2} wrap w="fill" minW={0}>
        <NativeSelect value={target ?? lastMoment?.id ?? ''} aria-label={t('chat.review_target')} onChange={e => setTarget(e.currentTarget.value)}>
          {moments.map(c => <option key={c.id} value={c.id}>{new Date(c.at).toLocaleString()} · {momentOf(c).text.slice(0, 48) || c.label.slice(0, 48)}</option>)}
        </NativeSelect>
        <Button variant="primary" icon="search" disabled={!moments.length || busy} onClick={() => runReview(target ?? lastMoment?.id ?? null)}>{t('chat.review_run')}</Button>
      </Row>
      {result && <ReviewResult review={result} onSend={sendToPi} />}
      {!moments.length && !result && <TypographyMuted>{t('chat.review_no_turns')}</TypographyMuted>}
    </Stack>
  );

  const mine = chatId ? log.filter(e => e.chat === chatId).reverse() : [];
  const history = (
    <Stack gap={3} minW={0}>
      <TypographyMuted>{t('chat.review_history_hint')}</TypographyMuted>
      {mine.length ? mine.map((e, i) => (
        <Stack key={i} gap={1} minW={0}>
          <TypographyMuted>{new Date(e.at).toLocaleString()}</TypographyMuted>
          <ReviewResult review={e.review} onSend={sendToPi} />
        </Stack>
      )) : <TypographyMuted>{t('chat.review_history_empty')}</TypographyMuted>}
    </Stack>
  );

  const settings = (
    <Stack gap={3} minW={0}>
      <Row as="label" gap={2} className="vesper-chat-review-auto">
        <Switch checked={auto} onCheckedChange={v => { setAuto(v); try { localStorage.setItem('vesper.chat.review', v ? 'on' : 'off'); } catch { /* this visit only */ } }} />
        {t('chat.review_auto')}
      </Row>
      <TypographyMuted>{t('chat.review_settings_note')}</TypographyMuted>
    </Stack>
  );

  return (
    <Stack gap={3} h="fill" minW={0} className="vesper-chat-review">
      {header}
      {section === 'review-overview' && overview}
      {section === 'review-time' && time}
      {section === 'review-audit' && audit}
      {section === 'review-history' && history}
      {section === 'review-settings' && settings}
    </Stack>
  );
}
