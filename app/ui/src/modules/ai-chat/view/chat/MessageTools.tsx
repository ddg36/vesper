// A message's tools, as SillyTavern has them (pi-extension/messages.ts does
// them on Pi's own session tree): the reply's swipes, edit in place (the
// person's text, or the reply's text and thinking), hide from the prompt /
// show again, delete, a real regenerate (the same message, no new one),
// continue the last reply. And the composer's Insert menu: what is typed goes
// in as a system message, a comment, or a line of a character; or the model
// writes the person's next message (impersonate), or goes on with its reply;
// and the prompt inspector: the last request the model got, as it went.
import { useState, useRef } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { FloatingPanel } from '/ui/components/basics/_shared/floatingPanel.tsx';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Field, FieldLabel } from '/ui/components/basics/field/Field.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { t } from '../../../../i18n';

export type Act = (command: Record<string, unknown>) => Promise<unknown>;

const blocks = (content: any): any[] => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []);
const textOf = (content: any) => blocks(content).filter(b => b?.type === 'text').map(b => b.text).join('\n');
const thinkingOf = (content: any) => blocks(content).filter(b => b?.type === 'thinking').map(b => b.thinking ?? '').join('\n');

type MessageEditMode = 'replace' | 'prepend' | 'append';

function EditDialog({ message, provider, onSave, onClose }: { message: any; provider?: string; onSave: (text: string, thinking: string | undefined, mode: MessageEditMode) => Promise<unknown>; onClose: () => void }) {
  const reply = message.role === 'assistant';
  const original = textOf(message.content);
  const [mode, setMode] = useState<MessageEditMode>('replace');
  const [text, setText] = useState(original);
  const hadThinking = thinkingOf(message.content);
  const [thinking, setThinking] = useState(hadThinking);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const changeMode = (next: MessageEditMode) => {
    if (saving) return;
    setMode(next); setText(next === 'replace' ? original : ''); setError(null);
  };
  const changed = mode === 'replace' ? (text !== original || (reply && thinking !== hadThinking)) : Boolean(text.trim());
  const save = () => {
    if (saving || !changed || (mode === 'replace' && !text.trim())) return;
    setSaving(true); setError(null);
    onSave(text, reply && mode === 'replace' ? thinking : undefined, mode)
      .then(onClose, e => { setError(e?.code ?? String(e)); setSaving(false); });
  };
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t(reply ? 'chat.edit_reply' : 'chat.edit_mine')}</DialogTitle>
          <DialogDescription>{t('chat.edit_in_place_help')}</DialogDescription>
        </DialogHeader>
        <Stack gap={3}>
          <Field orientation="vertical">
            <FieldLabel>{t('chat.edit_mode_title')}</FieldLabel>
            <Row gap={1} wrap>
              {(['replace', 'prepend', 'append'] as MessageEditMode[]).map(next => (
                <Button key={next} size="sm" variant={mode === next ? 'primary' : 'outline'}
                  active={mode === next} disabled={saving} onClick={() => changeMode(next)}>
                  {t('chat.edit_mode_' + next)}
                </Button>
              ))}
            </Row>
            <TypographyMuted>{t('chat.edit_mode_hint_' + mode)}</TypographyMuted>
          </Field>
          <Field orientation="vertical">
            <FieldLabel>{t(mode === 'replace' ? 'chat.edit_text' : 'chat.edit_add_text')}</FieldLabel>
            <Textarea rows={mode === 'replace' ? 10 : 6} value={text}
              aria-label={t(mode === 'replace' ? 'chat.edit_text' : 'chat.edit_add_text')}
              onInput={(e: Event) => setText((e.currentTarget as HTMLTextAreaElement).value)} />
          </Field>
          {reply && mode === 'replace' && (
            <Field orientation="vertical">
              <FieldLabel>{t('chat.edit_thinking')}</FieldLabel>
              <Textarea rows={5} value={thinking} placeholder={t('chat.edit_thinking_none')} aria-label={t('chat.edit_thinking')} onInput={(e: Event) => setThinking((e.currentTarget as HTMLTextAreaElement).value)} />
              {provider === 'openai-codex' && <TypographyMuted>{t('chat.edit_thinking_codex_note')}</TypographyMuted>}
            </Field>
          )}
          {error && <TypographyMuted>{t('chat.edit_failed')}: {error}</TypographyMuted>}
        </Stack>
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={onClose}>{t('common.cancel')}</Button>
          <Button variant="primary" icon="check" disabled={saving || !changed || (mode === 'replace' && !text.trim())} onClick={save}>{t('chat.edit_save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A message's tools: swipes (the last reply), and the ⋯ menu. */
export function MessageTools({ message, last, busy, speaker, provider, act, describe, onRewrite }: { message: any; last: boolean; busy: boolean; speaker?: string | null; provider?: string; act: Act; describe?: (message: any) => Promise<void>; onRewrite?: (entryId: string) => void }) {
  const [editing, setEditing] = useState(false);
  const swipesRef = useRef<HTMLDivElement>(null);
  const id = message.entryId as string | undefined;
  if (!id || busy) return null;
  const reply = message.role === 'assistant';
  const swipes = message.swipes as { ids: string[]; at: number } | null | undefined;
  const run = (command: Record<string, unknown>) => { act({ ...command, ...(speaker && { speaker }) }).catch(() => {}); };
  return (
    <>
      {swipes && (
        <FloatingPanel anchorEl={swipesRef.current} axis="horizontal" align="center" forceBody={true}>
          <Row gap={0} align="center" className="vesper-swipes" elRef={swipesRef}>
            <Button iconOnly size="sm" variant="ghost" icon="chevronLeft" disabled={swipes.at <= 0} title={t('chat.swipe_prev')} onClick={() => run({ type: 'tree', targetId: swipes.ids[swipes.at - 1] })} />
            <TypographyMuted>{swipes.at + 1}/{swipes.ids.length}</TypographyMuted>
            <Button iconOnly size="sm" variant="ghost" icon="chevronRight" title={t(swipes.at + 1 < swipes.ids.length ? 'chat.swipe_next' : 'chat.swipe_new')}
              onClick={() => (swipes.at + 1 < swipes.ids.length ? run({ type: 'tree', targetId: swipes.ids[swipes.at + 1] }) : run({ type: 'message-regenerate' }))} />
          </Row>
        </FloatingPanel>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon="moreHorizontal" title={t('chat.message_tools')} /></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem icon="edit" onClick={() => setEditing(true)}>{t(reply ? 'chat.edit_reply' : 'chat.edit_mine')}</DropdownMenuItem>
          {!reply && onRewrite && <DropdownMenuItem icon="split" onClick={() => onRewrite(id)}>{t('chat.edit_rewrite_from_here')}</DropdownMenuItem>}
          {message.edited && <DropdownMenuItem icon="undo" onClick={() => run({ type: 'message-edit', targetId: id, mode: 'restore' })}>{t('chat.edit_restore_original')}</DropdownMenuItem>}
          {message.hidden
            ? <DropdownMenuItem icon="eye" onClick={() => run({ type: 'message-hide', targetId: id, hidden: false })}>{t('chat.message_show')}</DropdownMenuItem>
            : <DropdownMenuItem icon="eyeOff" onClick={() => run({ type: 'message-hide', targetId: id, hidden: true })}>{t('chat.message_hide')}</DropdownMenuItem>}
          {!reply && describe && Array.isArray(message.content) && message.content.some((b: any) => b?.type === 'image') && (
            <DropdownMenuItem icon="eye" onClick={() => { describe(message).catch(() => {}); }}>{t('pics.describe_replace')}</DropdownMenuItem>
          )}
          {reply && last && <DropdownMenuItem icon="refresh" onClick={() => run({ type: 'message-regenerate' })}>{t('chat.regenerate_true')}</DropdownMenuItem>}
          {reply && last && <DropdownMenuItem icon="skipForward" onClick={() => run({ type: 'message-continue', targetId: id })}>{t('chat.continue')}</DropdownMenuItem>}
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="trash" danger onClick={() => run({ type: 'message-delete', targetId: id })}>{t('chat.message_delete')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {editing && <EditDialog message={message} provider={provider} onClose={() => setEditing(false)} onSave={(text, thinking, mode) => act({ type: 'message-edit', targetId: id, text, mode, ...(thinking !== undefined && { thinking }) })} />}
    </>
  );
}

/** The composer's Insert menu: the draft as a system message, a comment, a character's line; impersonate; continue. */
export function InsertMenu({ chatId, draft, characters, busy, act, onUsed, onImpersonate }: {
  chatId?: string; draft: string; characters: { id: string; name: string }[]; busy: boolean; act: Act; onUsed: () => void; onImpersonate: () => Promise<unknown>;
}) {
  const text = draft.trim();
  const insert = (kind: string, extra: Record<string, unknown> = {}) => act({ type: 'message-insert', kind, text, ...extra }).then(onUsed, () => {});
  const [inspected, setInspected] = useState<any>(null);
  return (
    <>
    {inspected && <PromptInspector request={inspected} act={act} onClose={() => setInspected(null)} />}
    <DropdownMenu>
      <DropdownMenuTrigger><Button iconOnly variant="ghost" icon="plus" disabled={busy} title={t('chat.insert')} /></DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>{text ? t('chat.insert_draft') : t('chat.insert_type_first')}</DropdownMenuLabel>
        <DropdownMenuItem icon="settings" disabled={!text} onClick={() => insert('system')}>{t('chat.insert_system')}</DropdownMenuItem>
        <DropdownMenuItem icon="note" disabled={!text} onClick={() => insert('comment')}>{t('chat.insert_comment')}</DropdownMenuItem>
        {characters.map(c => (
          <DropdownMenuItem key={c.id} icon="user" disabled={!text} onClick={() => insert('character', { speaker: c.id, name: c.name })}>{t('chat.insert_as', { name: c.name })}</DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem icon="sparkles" onClick={() => { onImpersonate().catch(() => {}); }}>{t('chat.impersonate')}</DropdownMenuItem>
        <DropdownMenuItem icon="skipForward" onClick={() => { act({ type: 'message-continue', ...(characters[0] && characters.length === 1 && { speaker: characters[0].id }) }).catch(() => {}); }}>{t('chat.continue')}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon="search" onClick={() => { act({ type: 'prompt-last' }).then(setInspected, (e: any) => setInspected({ error: String(e?.code ?? e?.message ?? e) })); }}>{t('chat.inspect')}</DropdownMenuItem>
        {/* Dry run: vesper's part of the next request (its prompt, each injection and where it comes from), the model not called. */}
        {chatId && characters.length > 0 && (
          <DropdownMenuItem icon="eye" onClick={() => { api<any>(`/ai-chat/chats/${chatId}/prompt-preview`, { recent: [] }).then(r => setInspected(asInspected(r)), (e: any) => setInspected({ error: String(e?.code ?? e?.message ?? e) })); }}>{t('chat.inspect_dry')}</DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
    </>
  );
}

/** vesper's prompt for a chat (crate prompt.rs pack) as the inspector shows a request: the system prompt, each injection at its depth. */
const asInspected = (pack: any) => pack?.active === false ? { none: true } : {
  at: Date.now(), model: t('chat.inspect_dry_model'),
  payload: { system: pack.system, messages: (pack.injections ?? []).map((i: any) => ({ role: i.role, content: `[${t('chat.inspect_depth', { n: i.depth })}] ${i.text}` })) },
  origins: [{ kind: 'prompt' }, ...(pack.injections ?? []).map((i: any) => ({ kind: i.source }))],
};

/** A message's words as the request carries them: text, a picture's tag, a tool call. */
const said = (m: any): string => {
  const c = m?.content;
  const parts = typeof c === 'string' ? [c] : Array.isArray(c) ? c.map((b: any) => b?.text ?? b?.thinking ?? (b?.type?.includes('image') ? `[${b.type}]` : JSON.stringify(b))) : [];
  for (const call of m?.tool_calls ?? []) parts.push(`→ ${call.function?.name ?? call.name}(${call.function?.arguments ?? ''})`);
  return parts.join('\n');
};

/** Origins whose message can leave the prompt from here (a depth note is edited where it is set). */
const HIDEABLE = new Set(['you', 'reply', 'greeting', 'picture', 'inserted', 'said']);

/** The last request the model got (pi-extension/messages.ts keeps it): every message in order with its role and
 *  why it is there (its origin), the tools, the sampling; a message of the chat can be hidden from the prompt here. */
export function PromptInspector({ request, act, onClose }: { request: any; act?: Act; onClose: () => void }) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const origins: { kind: string; entryId?: string }[] = request?.origins ?? [];
  const hide = (id: string) => act?.({ type: 'message-hide', targetId: id }).then(() => setHidden(h => new Set(h).add(id)), () => {});
  const p = request?.payload ?? {};
  // Codex Responses uses instructions + input, unlike Chat Completions.
  const messages: any[] = [
    ...(p.system || p.instructions ? [{ role: 'system', content: p.system ?? p.instructions }] : []),
    ...(Array.isArray(p.messages) ? p.messages : Array.isArray(p.input) ? p.input : []),
  ];
  const tools: string[] = (p.tools ?? []).map((x: any) => x.function?.name ?? x.name).filter(Boolean);
  const sampling = Object.entries(p).filter(([k, v]) => !['messages', 'input', 'tools', 'system', 'instructions', 'model', 'stream', 'stream_options'].includes(k) && (typeof v !== 'object' || v === null));
  const actualEffort = typeof p.reasoning?.effort === 'string' ? p.reasoning.effort : null;
  const chars = messages.reduce((n, m) => n + said(m).length, 0);
  return (
    <Dialog open onOpenChange={(o: boolean) => { if (!o) onClose(); }}>
      <DialogContent className="vesper-inspector">
        <DialogHeader>
          <DialogTitle>{t('chat.inspect')}</DialogTitle>
          <DialogDescription>
            {request?.error ? request.error : request?.none ? t('chat.inspect_none') : t('chat.inspect_help', { model: request.model, n: messages.length, k: Math.round(chars / 1000), when: new Date(request.at).toLocaleTimeString() })}
          </DialogDescription>
        </DialogHeader>
        {request?.payload && (
          <Stack gap={2} overflow="scroll-y" className="vesper-inspector-body">
            {(sampling.length > 0 || tools.length > 0 || actualEffort !== null) && (
              <Row gap={1} wrap>
                {actualEffort !== null && <Badge variant="secondary" title={t('chat.inspect_effort_help')}>
                  {t('chat.inspect_actual_effort', { level: actualEffort })}
                </Badge>}
                {sampling.map(([k, v]) => <Badge key={k} variant="outline">{k}: {String(v)}</Badge>)}
                {tools.length > 0 && <Badge variant="secondary" title={tools.join(', ')}>{t('chat.inspect_tools', { n: tools.length })}</Badge>}
              </Row>
            )}
            {messages.map((m, i) => {
              const words = said(m);
              const origin = origins[i];
              const gone = origin?.entryId ? hidden.has(origin.entryId) : false;
              return (
                <Stack key={i} gap={0} className={`vesper-inspector-message is-${m.role}${gone ? ' is-hidden' : ''}`}>
                  <Row gap={1} align="center">
                    <Badge variant={m.role === 'system' ? 'default' : 'outline'}>{i + 1} · {m.role}</Badge>
                    {origin && <Badge variant="secondary" title={t(`chat.origin_${origin.kind}_help`)}>{t(`chat.origin_${origin.kind}`)}</Badge>}
                    <Spacer />
                    {act && origin?.entryId && HIDEABLE.has(origin.kind) && (
                      gone ? <TypographyMuted>{t('chat.inspect_hidden')}</TypographyMuted>
                        : <Button size="sm" variant="ghost" icon="eyeOff" title={t('chat.inspect_hide_help')} onClick={() => hide(origin.entryId!)}>{t('chat.inspect_hide')}</Button>
                    )}
                    <TypographyMuted>{words.length}</TypographyMuted>
                  </Row>
                  {words.length > 1500
                    ? <details><summary>{words.slice(0, 300)}…</summary><pre>{words}</pre></details>
                    : <pre>{words}</pre>}
                </Stack>
              );
            })}
          </Stack>
        )}
        <DialogFooter>
          {request?.payload && <Button variant="ghost" icon="copy" onClick={() => navigator.clipboard?.writeText(JSON.stringify(request.payload, null, 2))}>{t('chat.inspect_copy')}</Button>}
          <Button variant="primary" onClick={onClose}>{t('common.accept')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** A literal system message and a comment, as the transcript shows them. */
export function InsertedLine({ kind, text }: { kind: 'system' | 'comment'; text: string }) {
  return (
    <Row gap={2} className={`vesper-inserted is-${kind}`} role="note">
      <span class="vesper-inserted-tag">{t(kind === 'system' ? 'chat.inserted_system' : 'chat.inserted_comment')}</span>
      <Spacer />
      <span class="vesper-inserted-text">{text}</span>
    </Row>
  );
}
