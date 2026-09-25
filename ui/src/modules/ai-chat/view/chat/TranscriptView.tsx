// The conversation. Each kind of message has its own shape (docs/AI_CHAT.md):
// the person's bubble on the right, a local model's bubble on the left, a
// cloud model as an accent bar. A small header (who, when) and icon-only
// actions on hover: copy, edit / regenerate (Pi's tree), send to scratchpad.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '/ui/components/basics/accordion/Accordion.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Lightbox } from '/ui/components/basics/lightbox/Lightbox.tsx';
import { Markdown, type CodeRenderer } from '/ui/components/basics/markdown/Markdown.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { t } from '../../../../i18n';
import { mermaidBlocks } from './Mermaid';
import { ToolCallView } from './ToolCallView';
import { blocks, isLocalUrl, resultText, type Message, type Transcript } from '../../scripts/chat/transcript';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';

// A call with no result is still running only while its turn is; otherwise
// it was cut (aborted, Pi stopped) and shows as cancelled.
function ToolCall({ call, transcript, results, live, open }: { call: any; transcript: Transcript; results: Map<string, Message>; live: boolean; open?: boolean }) {
  const run = transcript.tools[call.id];
  const past = results.get(call.id);
  const unfinished = live ? 'running' : 'cancelled';
  return (
    <ToolCallView call={{
      name: call.name,
      args: call.arguments,
      status: past ? (past.isError ? 'error' : 'done') : run && run.status !== 'running' ? run.status : unfinished,
      output: run?.output ?? (past ? resultText(past) : ''),
      details: run?.details ?? past?.details,
    }} open={open} />
  );
}

const messageText = (message: Message) => blocks(message).flatMap(b => (b.type === 'text' && b.text.trim() ? [b.text] : [])).join('\n\n');

type Kind = 'user' | 'local' | 'cloud';

function kindOf(message: Message, models: any[]): Kind {
  if (message.role === 'user') return 'user';
  // By its provider's server; a provider this Pi does not list is a cloud one.
  const provider = models.find(m => m.provider === message.provider);
  return provider && isLocalUrl(provider.baseUrl) ? 'local' : 'cloud';
}

const ROLE_ICON: Record<Kind, string> = { user: 'user', local: 'cpu', cloud: 'cloud' };

// The person's `!command`: amber, a `$` prompt, its output; `!!` stayed out of the model's context.
function ShellRun({ message, live }: { message: Message; live: boolean }) {
  const failed = !live && (message.cancelled || (message.exitCode ?? 0) !== 0);
  return (
    <Stack gap={1} className="vesper-chat-message is-bash">
      <Row gap={1} className="vesper-chat-message-header">
        {live ? <Spinner size={12} /> : <Icon name="terminal" size={12} />}
        <code class="vesper-chat-bash-command">$ {message.command}</code>
        <Spacer />
        {message.excludeFromContext && <Badge variant="outline" title={t('chat.bash_outside_title')}>{t('chat.bash_outside')}</Badge>}
        {failed && <Badge variant="destructive">{message.cancelled ? t('chat.tool_cancelled') : t('chat.bash_exit', { code: message.exitCode ?? '?' })}</Badge>}
      </Row>
      {message.output ? <pre class="vesper-chat-bash-output">{message.output}</pre> : null}
    </Stack>
  );
}

// Where the conversation went on through a compaction, or came back from another branch.
function SummaryMark({ message }: { message: Message }) {
  const compaction = message.role === 'compactionSummary';
  return (
    <Accordion className="vesper-chat-mark">
      <AccordionItem value="summary">
        <AccordionTrigger>
          <Icon name={compaction ? 'layers' : 'split'} size={13} />{' '}
          {compaction ? t('chat.compacted', { tokens: message.tokensBefore ?? '?' }) : t('chat.branch_summary')}
        </AccordionTrigger>
        <AccordionContent><Markdown text={message.summary ?? ''} /></AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

const SHOWN = ['user', 'assistant', 'bashExecution', 'compactionSummary', 'branchSummary'];
const LONG_CHARS = 700;

function PersonText({ text }: { text: string }) {
  const long = text.length > LONG_CHARS || text.split('\n').length > 12;
  const [open, setOpen] = useState(false);
  return (
    <Stack gap={0}>
      <div class={`vesper-chat-text${long && !open ? ' is-folded' : ''}`}>{text}</div>
      {long && (
        <div class="vesper-chat-fold">
          <Button iconOnly size="sm" variant="ghost" icon={open ? 'chevron-up' : 'chevron-down'} title={t(open ? 'chat.fold' : 'chat.unfold')} onClick={() => setOpen(!open)} />
        </div>
      )}
    </Stack>
  );
}

// An image in a message: a thumbnail; a click opens it big (save = download).
function MessageImage({ block }: { block: { mimeType?: string; data?: string } }) {
  const [open, setOpen] = useState(false);
  if (!block.data) return null;
  const src = `data:${block.mimeType ?? 'image/png'};base64,${block.data}`;
  return (
    <>
      <img class="vesper-chat-image" src={src} alt={t('chat.image')} title={t('chat.image_open')} onClick={() => setOpen(true)} />
      {open && <Lightbox src={src} alt={t('chat.image')} onClose={() => setOpen(false)} />}
    </>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
  return <Button iconOnly size="sm" variant="ghost" icon={copied ? 'check' : 'copy'} title={t('chat.copy')} onClick={copy} />;
}

export interface MessageActions {
  onSendToNote?: (message: { markdown: string; entryId?: string }) => void;
  /** Back to just before one of the person's messages; its text goes to the composer. */
  onEdit?: (entryId: string) => void;
  /** A new session from just before one of the person's messages (Pi's fork). */
  onFork?: (entryId: string) => void;
  /** Ask again: the person's message before this answer, sent anew. */
  onRegenerate?: (userEntryId: string, text: string) => void;
}

/** code: how fenced code blocks are drawn (mermaid diagrams by default). */
/** expand: every thinking block / tool call open (Ctrl+T / Ctrl+O). */
export function TranscriptView({ transcript, models = [], code = mermaidBlocks, onSendToNote, onEdit, onFork, onRegenerate, expand }: {
  transcript: Transcript; models?: any[]; code?: CodeRenderer; expand?: { thinking: boolean; tools: boolean };
} & MessageActions) {
  const scroller = useRef<HTMLElement>(null);
  const end = useRef<HTMLDivElement>(null);
  // Follow new messages only while at the bottom: reading older ones is not interrupted.
  const [atBottom, setAtBottom] = useState(true);
  useEffect(() => { if (atBottom) end.current?.scrollIntoView({ block: 'end' }); }, [transcript]);
  const onScroll = () => {
    const el = scroller.current;
    if (el) setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
  };
  const results = new Map(transcript.messages.filter(m => m.role === 'toolResult').map(m => [m.toolCallId!, m]));
  const visible = transcript.messages.filter(m => SHOWN.includes(m.role));

  if (!visible.length) {
    return (
      <Stack grow align="center" justify="center"><Empty>
        <EmptyHeader>
          <EmptyMedia icon="spark" />
          <EmptyTitle>{t('chat.empty')}</EmptyTitle>
        </EmptyHeader>
      </Empty></Stack>
    );
  }
  return (
    <Stack gap={3} className="vesper-chat-transcript" elRef={scroller} onScroll={onScroll}>
      {visible.map((message, i) => {
        if (message.role === 'bashExecution') return <ShellRun key={i} message={message} live={!message.entryId} />;
        if (message.role !== 'user' && message.role !== 'assistant') return <SummaryMark key={i} message={message} />;
        const kind = kindOf(message, models);
        const live = transcript.busy && i === visible.length - 1;
        const text = messageText(message);
        const asked = kind !== 'user' ? visible.slice(0, i).reverse().find(m => m.role === 'user') : undefined;
        const tokens = message.usage?.output;
        return (
          <Stack key={i} gap={1} className={`vesper-chat-message is-${kind}`}>
            <Row gap={1} className="vesper-chat-message-header">
              {live && kind !== 'user' ? <Spinner size={12} /> : <Icon name={ROLE_ICON[kind]} size={12} />}
              <span class="vesper-chat-message-who">{kind === 'user' ? t('chat.you') : message.model ?? 'Pi'}</span>
              <Spacer />
              {message.timestamp && <time title={new Date(message.timestamp).toLocaleString()}>{new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>}
            </Row>
            {blocks(message).map((block: any, j) =>
              block.type === 'text' ? (kind === 'user' ? <PersonText key={j} text={block.text} /> : <Markdown key={j} text={block.text} code={code} />)
              : block.type === 'thinking' ? (
                <Accordion key={`${j}${expand?.thinking}`} defaultValue={expand?.thinking ? 'thinking' : undefined} className="vesper-chat-thinking">
                  <AccordionItem value="thinking">
                    <AccordionTrigger>{t('chat.thinking')}</AccordionTrigger>
                    <AccordionContent>{block.thinking}</AccordionContent>
                  </AccordionItem>
                </Accordion>
              )
              : block.type === 'image' ? <MessageImage key={j} block={block} />
              : block.type === 'toolCall' ? <ToolCall key={`${j}${expand?.tools}`} call={block} transcript={transcript} results={results} live={live} open={expand?.tools} />
              : null,
            )}
            {message.errorMessage && <Badge variant="destructive">{message.errorMessage}</Badge>}
            {text && !live && (
              <Row gap={0} className="vesper-chat-message-actions">
                <CopyButton text={text} />
                {kind === 'user' && onEdit && message.entryId && !transcript.busy && (
                  <Button iconOnly size="sm" variant="ghost" icon="edit" title={t('chat.edit')} onClick={() => onEdit(message.entryId!)} />
                )}
                {kind === 'user' && onFork && message.entryId && !transcript.busy && (
                  <Button iconOnly size="sm" variant="ghost" icon="split" title={t('chat.fork_here')} onClick={() => onFork(message.entryId!)} />
                )}
                {kind !== 'user' && onRegenerate && asked?.entryId && !transcript.busy && (
                  <Button iconOnly size="sm" variant="ghost" icon="refresh" title={t('chat.regenerate')} onClick={() => onRegenerate(asked.entryId!, messageText(asked))} />
                )}
                {kind !== 'user' && onSendToNote && (
                  <Button iconOnly size="sm" variant="ghost" icon="note" title={t('chat.send_to_note')} onClick={() => onSendToNote({ markdown: text, entryId: message.entryId })} />
                )}
                {tokens ? <span class="vesper-chat-message-meta" title={t('chat.tokens_title')}>{t('chat.tokens', { count: tokens })}</span> : null}
              </Row>
            )}
          </Stack>
        );
      })}
      {transcript.busy && <Row className="vesper-chat-busy"><Spinner size={14} /> {t('chat.working')}</Row>}
      <div ref={end} />
      {!atBottom && (
        <div class="vesper-chat-to-bottom">
          <Button iconOnly icon="arrow-down" title={t('chat.to_bottom')} onClick={() => end.current?.scrollIntoView({ block: 'end', behavior: 'smooth' })} />
        </div>
      )}
    </Stack>
  );
}
