// Model duel (scripts/chat/duel.ts): DuelStart picks 2–3 models and the ask,
// each model gets its own chat in its own worktree; DuelCompare shows what
// each one changed, side by side, and applies the winner to the real folder.
// A sandbox is a duel of one: a turn tried aside, applied only when good —
// on the chat's folder or on vesper's own code (vesper improving itself).
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import { readableDiff } from '../../scripts/chat/checkpoints';
import { queueDuel, stats } from '../../scripts/chat/duel';
import { modelKey } from './ComposerBar';

const MAX = 3;

export function DuelStart({ chatId, models, current, draft, sandbox = false, onStarted, onClose }: {
  chatId: string; models: any[]; current?: any; draft: string; sandbox?: boolean; onStarted: (chatIds: string[]) => void; onClose: () => void;
}) {
  const max = sandbox ? 1 : MAX;
  const [picked, setPicked] = useState<string[]>(() => (sandbox && current ? [modelKey(current)] : []));
  const [text, setText] = useState(draft);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Vesper's own source, when this build can see it: the sandbox can work on vesper itself.
  const [source, setSource] = useState<string | null>(null);
  const [onVesper, setOnVesper] = useState(false);
  useEffect(() => { if (sandbox) api<{ folder: string | null }>('/ai-chat/self').then(r => setSource(r.folder), () => {}); }, [sandbox]);
  const toggle = (key: string, on: boolean) => setPicked(p => (on ? [...p, key].slice(-max) : p.filter(k => k !== key)));
  const start = async () => {
    const chosen = picked.map(key => models.find(m => modelKey(m) === key)).filter(Boolean);
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ origin_chat: string; contestants: { chat_id: string; model: string }[] }>(`/ai-chat/chats/${chatId}/duel`, { models: chosen.map(m => m.name ?? m.id), sandbox, vesper: onVesper });
      const ask = onVesper ? t('chat.improve_prompt', { ask: text.trim() }) : text.trim();
      r.contestants.forEach((c, i) => queueDuel(c.chat_id, { text: ask, provider: chosen[i].provider, modelId: chosen[i].id }));
      onStarted(r.contestants.map(c => c.chat_id));
    } catch (e: any) {
      setError(e?.code ?? String(e));
      setBusy(false);
    }
  };
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-duel-dialog">
      <DialogHeader>
        <DialogTitle>{t(sandbox ? 'chat.sandbox_title' : 'chat.duel_title')}</DialogTitle>
        <DialogDescription>{t(sandbox ? 'chat.sandbox_about' : 'chat.duel_about')}</DialogDescription>
      </DialogHeader>
      <Stack gap={2}>
        <Stack gap={1} className="vesper-duel-models">
          {models.map(m => (
            <Row as="label" gap={2} key={modelKey(m)}>
              <Checkbox checked={picked.includes(modelKey(m))} onCheckedChange={(on: boolean) => toggle(modelKey(m), on)} />
              <span>{m.name ?? m.id}</span><TypographyMuted>{m.provider}</TypographyMuted>
            </Row>
          ))}
        </Stack>
        {source && (
          <Row as="label" gap={2}><Switch checked={onVesper} onCheckedChange={setOnVesper} /> {t('chat.improve_vesper')}<TypographyMuted>{source}</TypographyMuted></Row>
        )}
        <Textarea autoGrow maxRows={10} value={text} placeholder={t(onVesper ? 'chat.improve_placeholder' : 'chat.duel_prompt')} onInput={(e: any) => setText(e.currentTarget.value)} />
        {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      </Stack>
      <DialogFooter>
        <TypographyMuted>{t('chat.duel_picked', { n: picked.length, max })}</TypographyMuted>
        <Spacer />
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="primary" icon={sandbox ? 'layers' : 'split'} disabled={busy || picked.length < (sandbox ? 1 : 2) || !text.trim()} onClick={start}>
          {busy ? <Spinner size={12} /> : t(sandbox ? 'chat.sandbox_start' : 'chat.duel_start')}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

type Contestant = { chat_id: string; title: string; diff: string };

export function DuelCompare({ chatId, onDone, onClose }: { chatId: string; onDone: (originChat: string) => void; onClose: () => void }) {
  const [duel, setDuel] = useState<{ origin_chat: string; contestants: Contestant[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api<typeof duel>(`/ai-chat/chats/${chatId}/duel`).then(setDuel, (e: any) => setError(e?.code ?? String(e))); }, [chatId]);
  const finish = async (winner: string, apply: boolean) => {
    setBusy(winner);
    setError(null);
    try {
      const r = await api<{ origin_chat: string }>(`/ai-chat/chats/${winner}/duel/finish`, { apply });
      onDone(r.origin_chat);
    } catch (e: any) {
      setError(e?.code ?? String(e));
      setBusy(null);
    }
  };
  return (
    <DialogContent open onOpenChange={onClose} className="vesper-duel-dialog is-compare">
      <DialogHeader><DialogTitle>{t('chat.duel_compare')}</DialogTitle></DialogHeader>
      {!duel && !error && <Spinner size={16} />}
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      {duel && (
        <div class="vesper-duel-columns">
          {duel.contestants.map(c => {
            const s = stats(c.diff);
            return (
              <Stack gap={1} key={c.chat_id} className={`vesper-duel-column${c.chat_id === chatId ? ' is-here' : ''}`}>
                <Row gap={2}>
                  <strong>{c.title}</strong>
                  <Spacer />
                  <TypographyMuted>{t('chat.duel_stats', s)}</TypographyMuted>
                </Row>
                {c.diff.trim() ? <CodeView lang="diff" text={readableDiff(c.diff)} /> : <TypographyMuted>{t('chat.duel_nothing')}</TypographyMuted>}
                <Button size="sm" variant="primary" icon="check" disabled={!!busy || !c.diff.trim()} onClick={() => finish(c.chat_id, true)}>
                  {busy === c.chat_id ? <Spinner size={12} /> : t('chat.duel_apply')}
                </Button>
              </Stack>
            );
          })}
        </div>
      )}
      <DialogFooter>
        <TypographyMuted>{t('chat.duel_apply_about')}</TypographyMuted>
        <Spacer />
        <Button variant="ghost" icon="trash" disabled={!!busy || !duel} onClick={() => finish(chatId, false)}>{t('chat.duel_discard')}</Button>
      </DialogFooter>
    </DialogContent>
  );
}
