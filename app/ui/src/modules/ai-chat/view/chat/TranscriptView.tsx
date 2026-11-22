import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { ImageInline, SimpleImage } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Fragment } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { estimatedRowHeight, rowOffsets, visibleRows } from '../../scripts/chat/virtualTranscript.ts';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '/ui/components/basics/accordion/Accordion.tsx';
import { CollapsibleLine } from '/ui/components/basics/collapsible/Collapsible.tsx';
import { Message as Bubble, MessageActions, MessageCommand, MessageHeader, MessageMeta, MessageOutput } from '/ui/components/basics/message/Message.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Lightbox } from '/ui/components/basics/lightbox/Lightbox.tsx';
import { Markdown, type CodeRenderer } from '/ui/components/basics/markdown/Markdown.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { t } from '../../../../i18n';
import { navigate } from '../../../../navigate';
import { mermaidBlocks } from './Mermaid';
import { ChatActivity } from './ChatActivity';
import { formatElapsed } from '../../scripts/chat/piStatus.ts';
import type { Slot } from '../../scripts/chat/pulse.ts';
import { ToolCallView, type Ghost } from './ToolCallView';
import { placed, splitMarkers } from '../../scripts/chat/markers';
import { blocks, groupShell, imagesOf, mergeTurns, isLocalUrl, resultImages, resultText, type Message, type Transcript } from '../../scripts/chat/transcript';
import { pendingDelivered, type PendingSend } from '../../scripts/chat/pendingSend.ts';
import { generatedReplyImages, isGeneratedImageTool } from '../../scripts/chat/generatedImages.ts';
import { conversationMedia, mediaSource } from '../../scripts/chat/mediaInventory.ts';
import { voiceModelName, selectedVoiceModelName } from '/ui/src/shared/voiceModelName.ts';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import type { SelectAction } from '../../scripts/chat/selection';
import { SelectionBar } from './SelectionBar';
import { useActive } from '../../../../activity';
import { InsertedLine } from './MessageTools';
import type { ComponentChildren } from 'preact';
import { Avatar, AvatarFallback, AvatarImage } from '/ui/components/basics/avatar/Avatar.tsx';
import { attribute, greetingsFirst } from '../../scripts/characters/group.ts';
import { withoutPictureAsk } from '../../scripts/characters/pictureAsk.ts';
import { resolveMacros } from '../../scripts/characters/card.ts';

/** A chat played with characters: who wrote each reply, their pictures, the person's name. */
export interface CastView { solo: { id: string; name: string } | null; avatars: Record<string, string>; you?: string; youAvatar?: string; faceOf?: (id: string, message: any) => string | undefined }

function Face({ name, src }: { name: string; src?: string }) {
  return <Avatar size="xs">{src && <AvatarImage src={src} alt={name} />}<AvatarFallback>{name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>;
}

function ToolCall({ call, transcript, results, live, open, onOpenChange, onRevert, ghost, onFix }: { call: any; transcript: Transcript; results: Map<string, Message>; live: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; onRevert?: () => void; ghost?: Ghost; onFix?: (text: string) => void }) {
 const run = transcript.tools[call.id];
 const past = results.get(call.id);
 const unfinished = live? 'running' : 'cancelled';
 return (
 <ToolCallView call={{
 name: call.name,
 args: call.arguments,
 status: past? (past.isError? 'error' : 'done') : run && run.status!== 'running'? run.status : unfinished,
 output: run?.output?? (past? resultText(past) : ''),
 // Generated images render as assistant reply content, not in this accordion.
 images: isGeneratedImageTool(call.name) ? [] : run?.images?? (past? resultImages(past) : []),
 details: run?.details?? past?.details,
 startedAt: run?.startedAt,
 endedAt: run?.endedAt,
 }} open={open} onOpenChange={onOpenChange} onRevert={onRevert} ghost={ghost} onFix={onFix} />
 );
}

function CanvasMark({ details }: { details?: { open?: boolean; folder?: string | null; errors?: number } }) {
 return (
 <Row gap={1} className="vesper-canvas-mark-line" title={t('canvas.notice_title')}>
 <Icon name="palette" size={13} />
 {details?.open? t('canvas.notice_open', { name: details.folder?.split('/').pop()?? '' }) : t('canvas.notice_closed')}
 {details?.open &&!!details.errors && <span class="vesper-canvas-mark-errors">· {t('canvas.notice_errors', { count: details.errors })}</span>}
 </Row>
 );
}

const messageText = (message: Message) => blocks(message).flatMap(b => (b.type === 'text' && b.text.trim()? [b.text] : [])).join('\n\n');

type Kind = 'user' | 'local' | 'cloud';

function kindOf(message: Message, models: any[]): Kind {
 if (message.role === 'user') return 'user';
 const provider = models.find(m => m.provider === message.provider);
 return provider && isLocalUrl(provider.baseUrl)? 'local' : 'cloud';
}

const ROLE_ICON: Record<Kind, string> = { user: 'user', local: 'cpu', cloud: 'cloud' };

function ShellRun({ message, live }: { message: Message; live: boolean }) {
 const runs: Message[] = (message as any).runs?? [message];
 return (
 <Bubble tone="bash" live={live}>
 {runs.map((run, i) => {
 const running = live && i === runs.length - 1;
 const failed =!running && (run.cancelled || (run.exitCode?? 0)!== 0);
 return (
 <Fragment key={i}>
 <MessageHeader icon={running? <Spinner size={12} /> : 'terminal'} end={<>
 {run.excludeFromContext && <Badge variant="outline" title={t('chat.bash_outside_title')}>{t('chat.bash_outside')}</Badge>}
 {failed && <Badge variant="destructive">{run.cancelled? t('chat.tool_cancelled') : t('chat.bash_exit', { code: run.exitCode?? '?' })}</Badge>}
 </>}>
 <MessageCommand>$ {run.command}</MessageCommand>
 </MessageHeader>
 {run.output? <MessageOutput>{run.output}</MessageOutput> : null}
 </Fragment>
 );
 })}
 </Bubble>
 );
}

const NOTICE: Record<string, { tone: string; icon: string }> = { retry: { tone: 'warn', icon: 'refresh' }, retry_ok: { tone: 'ok', icon: 'check' }, retry_failed: { tone: 'err', icon: 'warning' } };
function Notice({ notice }: { notice: any }) {
 const reason = notice.reason? `: ${notice.reason}` : '';
 const text = notice.kind === 'retry'? t('chat.retry_start', { attempt: notice.attempt, max: notice.max?? '?' }) + reason
 : notice.kind === 'retry_ok'? t('chat.retry_ok', { attempt: notice.attempt })
 : t('chat.retry_failed', { attempt: notice.attempt }) + reason;
 const look = NOTICE[notice.kind]?? NOTICE.retry;
 return <Alert variant="inline" tone={look.tone} icon={look.icon}>{text}</Alert>;
}

function SummaryMark({ message, lastCompaction }: {
 message: Message; lastCompaction?: Transcript['lastCompaction'];
}) {
 const compaction = message.role === 'compactionSummary';
 const recent = compaction && !!message.timestamp && !!lastCompaction &&
   Math.abs(message.timestamp - lastCompaction.endedAt) < 30_000 ? lastCompaction : undefined;
 const before = message.tokensBefore ?? recent?.before;
 const after = message.tokensAfter ?? recent?.after;
 const saved = before && after !== undefined && after <= before
   ? Math.round(100 * (before - after) / before) : null;
 const label = compaction
   ? t('chat.compacted', { tokens: before?.toLocaleString() ?? '?' }) +
     (after !== undefined ? ' → ' + after.toLocaleString() : '') +
     (saved !== null ? ' · ' + t('chat.activity.saved', { pct: saved }) : '') +
     (recent ? ' · ' + formatElapsed(recent.ms) : '')
   : t('chat.branch_summary');
 return <Stack gap={1}>
   <Separator label={<><Icon name={compaction ? 'layers' : 'split'} size={13} />{label}</>} />
   <CollapsibleLine kind="aside" label={t('chat.summary')}>
     <Markdown text={message.summary ?? ''} />
   </CollapsibleLine>
 </Stack>;
}

const SHOWN = ['user', 'assistant', 'bashExecution', 'compactionSummary', 'branchSummary', 'notice', 'custom'];
const DRAWN_CUSTOM = new Set(['vesper-canvas', 'vesper-image', 'vesper-system', 'vesper-comment', 'vesper-said', 'vesper-greeting']);
const drawn = (message: Message) => message.role !== 'custom' || DRAWN_CUSTOM.has((message as any).customType);
const LONG_CHARS = 700;

function PersonText({ text }: { text: string }) {
 const long = text.length > LONG_CHARS || text.split('\n').length > 12;
 const [open, setOpen] = useState(false);
 return (
 <Stack gap={0}>
 <div class={`vesper-chat-text${long &&!open? ' is-folded' : ''}`}>{text}</div>
 {long && (
 <Row gap={0} justify="end" className="vesper-chat-fold">
 <Button iconOnly size="sm" variant="ghost" icon={open? 'chevron-up' : 'chevron-down'} title={t(open? 'chat.fold' : 'chat.unfold')} onClick={() => setOpen(!open)} />
 </Row>
 )}
 </Stack>
 );
}

/** A message's text with its `[image N]` marks as the pictures themselves, in place. */
function TextWithPictures({ text, pictures, onOpenMedia }: { text: string; pictures: Array<{ mimeType?: string; data?: string }>; onOpenMedia: (src: string) => void }) {
 return (
 <div class="vesper-chat-text">
 {splitMarkers(text, pictures.length).map((part, i) => (typeof part === 'string' ? part
 : <ImageInline key={i} src={`data:${pictures[part - 1].mimeType?? 'image/png'};base64,${pictures[part - 1].data}`} name={`${t('chat.image')} ${part}`}
     onExpand={() => onOpenMedia(`data:${pictures[part - 1].mimeType?? 'image/png'};base64,${pictures[part - 1].data}`)} />))}
 </div>
 );
}

function MessageImage({ block, onDraw, onOpenMedia }: { block: { mimeType?: string; data?: string; src?: string }; onDraw?: (src: string) => void; onOpenMedia: (src: string) => void }) {
 if (!block.data && !block.src) return null;
 const src = block.src ?? `data:${block.mimeType?? 'image/png'};base64,${block.data}`;
 return (
 <>
 <SimpleImage src={src} alt={t('chat.image')} className="vesper-chat-image" fit="contain" radius="md" expandable={false} onClick={() => onOpenMedia(src)} />
 {onDraw && <Button size="sm" variant="ghost" icon="brush" onClick={() => onDraw(src)}>{t('chat.image_draw_copy')}</Button>}
 </>
 );
}

function RestoreButton({ onClick, preview }: { onClick: () => void; preview?: () => Promise<string> }) {
 const [shown, setShown] = useState<string | null>(null);
 const peek = () => { if (preview && shown === null) { setShown(''); preview().then(text => setShown(text || t('chat.restore_nothing')), () => setShown(null)); } };
 return <Button iconOnly size="sm" variant="ghost" icon="history" title={shown? `${t('chat.restore_files')}\n\n${shown}` : t('chat.restore_files')} onMouseEnter={peek} onFocus={peek} onClick={onClick} />;
}

function CopyButton({ text }: { text: string }) {
 const [copied, setCopied] = useState(false);
 const copy = () => navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); });
 return <Button iconOnly size="sm" variant="ghost" icon={copied? 'check' : 'copy'} title={t('chat.copy')} onClick={copy} />;
}

export interface MessageActions {
 onSendToNote?: (message: { markdown: string; entryId?: string }) => void;
 onEdit?: (entryId: string) => void;
 onFork?: (entryId: string) => void;
 onRegenerate?: (userEntryId: string, text: string, images: ReturnType<typeof imagesOf>) => void;
 onEndThinking?: () => void;
 onDrawImage?: (src: string) => void;
 onRestore?: (entryId: string) => void;
 hasCheckpoint?: (entryId: string) => boolean;
 previewRestore?: (entryId: string) => Promise<string>;
 onRevertTool?: (toolCallId: string) => void;
 revertable?: (toolCallId: string) => boolean;
 ghosts?: Record<string, Ghost>;
 onFixTests?: (text: string) => void;
 /** A message's own tools (MessageTools): `last` is the last reply, `speaker` the character who wrote it. */
 tools?: (message: any, last: boolean, speaker: string | null) => any;
 /** A picture message (Pictures.tsx). */
 picture?: (message: any) => any;
}

export function TranscriptView({ transcript, chatId, contextTokens = 0, contextWindow, promptSlot, pending, onRetryPending, canRetryVoice = false, assistantName = 'Pi', models = [], code = mermaidBlocks, tools, picture, onSendToNote, onEdit, onFork, onRegenerate, onEndThinking, onDrawImage, onRestore, hasCheckpoint, previewRestore, onRevertTool, revertable, ghosts, onFixTests, expand, onRemember, onSelect, cast, intro }: {
 transcript: Transcript; chatId?: string; contextTokens?: number; contextWindow?: number; promptSlot?: Slot | null; pending?: PendingSend | null; onRetryPending?: () => void; canRetryVoice?: boolean; assistantName?: string; models?: any[]; code?: CodeRenderer;
 cast?: CastView;
 /** Shown while the conversation is empty (a character's greeting). */
 intro?: ComponentChildren;
 expand?: { thinking: boolean; tools: boolean; redraw?: number };
 onRemember?: (kind: 'thinking' | 'tools', open: boolean) => void;
 onSelect?: (action: SelectAction, text: string, code: boolean) => void;
} & MessageActions) {
 const isTabActive = useActive();
  const scroller = useRef<HTMLElement>(null);
 const follow = useRef(true);
 const lastTop = useRef(0);
 const [atBottom, setAtBottom] = useState(true);
 // Culling: keep the Pi transcript complete, but mount only the messages near
 // the viewport. Heights are measured as rows arrive and used as scroll spacers.
 const virtualList = useRef<HTMLDivElement>(null);
 const measured = useRef(new Map<string, number>());
 const estimates = useRef(new WeakMap<Message, { columns: number; height: number }>());
 const [sizesVersion, setSizesVersion] = useState(0);
 const [viewportWidth, setViewportWidth] = useState(780);
 const [windowRange, setWindowRange] = useState({ start: 0, end: 32 });
 const windowFrame = useRef<number | null>(null);
 const measureFrame = useRef<number | null>(null);
 const offsetsRef = useRef<number[]>([0]);
 const rowKey = (message: Message, index: number) =>
   `${index}:${message.entryId ?? `${message.role}:${message.timestamp ?? ''}`}`;
 const requestWindow = () => {
   if (windowFrame.current !== null) return;
   windowFrame.current = requestAnimationFrame(() => {
     windowFrame.current = null;
     const el = scroller.current;
     const list = virtualList.current;
     if (!el || !list) return;
     const next = visibleRows(offsetsRef.current, el.scrollTop - list.offsetTop, el.clientHeight);
     setWindowRange(prev => prev.start === next.start && prev.end === next.end
       ? prev : { start: next.start, end: next.end });
   });
 };
 useEffect(() => {
   measured.current.clear();
   estimates.current = new WeakMap();
   setSizesVersion(n => n + 1);
   setWindowRange({ start: 0, end: 32 });
   follow.current = true;
   lastTop.current = 0;
   setAtBottom(true);
 }, [chatId]);
 useEffect(() => {
   const el = scroller.current;
   if (!el) return;
   const observer = new ResizeObserver(() => {
     setViewportWidth(w => Math.abs(w - el.clientWidth) > 20 ? el.clientWidth : w);
     requestWindow();
   });
   observer.observe(el);
   return () => observer.disconnect();
 }, [chatId, transcript.messages.length > 0, !!pending]);
 useEffect(() => () => {
   if (windowFrame.current !== null) cancelAnimationFrame(windowFrame.current);
   if (measureFrame.current !== null) cancelAnimationFrame(measureFrame.current);
 }, []);
 const pin = () => {
 const el = scroller.current;
 if (!el || !follow.current) return;
 el.scrollTop = el.scrollHeight;
 // VN classic: the line scrolls inside its own capped box — keep its end in view too.
 const last = el.lastElementChild as HTMLElement | null;
 if (last && last.scrollHeight > last.clientHeight + 1) last.scrollTop = last.scrollHeight;
 };
 const toEnd = () => { follow.current = true; scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' }); };
 const leave = () => { follow.current = false; };
 const results = useMemo(() => new Map(transcript.messages.filter(m => m.role === 'toolResult').map(m => [m.toolCallId!, m])), [transcript.messages]);
 const grouped = useMemo(() => groupShell(mergeTurns(greetingsFirst(transcript.messages.filter(m => SHOWN.includes(m.role))))), [transcript.messages]);
 // Speaker markers affect attribution but never draw a bubble or take scroll space.
 const visible = useMemo(() => grouped.filter(drawn), [grouped]);
 const heights = useMemo(() => {
   const columns = Math.max(28, Math.floor((viewportWidth - 110) / 8));
   return visible.map((message, i) => {
     const actual = measured.current.get(rowKey(message, i));
     if (actual !== undefined) return actual;
     const cached = estimates.current.get(message);
     if (cached?.columns === columns) return cached.height;
     const height = estimatedRowHeight(message, columns);
     estimates.current.set(message, { columns, height });
     return height;
   });
 }, [visible, sizesVersion, viewportWidth]);
 const offsets = useMemo(() => rowOffsets(heights), [heights]);
 offsetsRef.current = offsets;
 const virtual = visible.length > 50;
 const start = virtual ? Math.min(windowRange.start, Math.max(0, visible.length - 1)) : 0;
 const end = virtual ? Math.min(visible.length, Math.max(start + 1, windowRange.end)) : visible.length;
 // Track the real height of every mounted row, including images and expanded tools.
 useEffect(() => {
   const list = virtualList.current;
   if (!list) return;
   const observer = new ResizeObserver(entries => {
     let changed = false;
     let above = 0;
     const scrollBounds = scroller.current?.getBoundingClientRect();
     for (const entry of entries) {
       const row = entry.target as HTMLElement;
       const key = row.dataset.rowKey;
       if (!key) continue;
       const index = Number(row.dataset.rowIndex);
       const height = entry.borderBoxSize?.[0]?.blockSize ?? row.getBoundingClientRect().height;
       const previous = measured.current.get(key) ?? heights[index];
       if (Number.isFinite(height) && Math.abs(previous - height) > 1) {
         measured.current.set(key, height);
         changed = true;
         if (scrollBounds && row.getBoundingClientRect().bottom <= scrollBounds.top + 1) above += height - previous;
       }
     }
     if (!changed) return;
     if (above && !follow.current && scroller.current) scroller.current.scrollTop += above;
     if (measureFrame.current === null) {
       measureFrame.current = requestAnimationFrame(() => {
         measureFrame.current = null;
         setSizesVersion(n => n + 1);
       });
     }
   });
   for (const row of list.querySelectorAll('.vesper-chat-virtual-row')) observer.observe(row);
   return () => observer.disconnect();
 }, [start, end, chatId, visible.length, visible[visible.length - 1]?.entryId]);
 // Generated image payloads can be megabytes. Extract only rendered rows;
 // build the full gallery only when someone actually opens media.
 const generatedByIndex = useMemo(() => {
   const found = new Map<number, string[]>();
   for (let i = start; i < end; i++) found.set(i, generatedReplyImages(visible[i], results, transcript.tools));
   return found;
 }, [visible, start, end, results, transcript.tools]);
 const [openedMedia, setOpenedMedia] = useState<number | null>(null);
 const gallery = useMemo(() => openedMedia === null ? [] : conversationMedia(
   visible, visible.map(message => generatedReplyImages(message, results, transcript.tools))
 ), [openedMedia === null, visible, results, transcript.tools]);
 const onOpenMedia = (src: string) => {
   const items = openedMedia === null
     ? conversationMedia(visible, visible.map(message => generatedReplyImages(message, results, transcript.tools)))
     : gallery;
   const at = items.findIndex(item => item.src === src);
   if (at >= 0) setOpenedMedia(at);
 };
 useEffect(() => { const raf = requestAnimationFrame(() => { pin(); requestWindow(); }); return () => cancelAnimationFrame(raf); }, [visible, pending, transcript.busy, sizesVersion]);
 const onScroll = () => {
 const el = scroller.current;
 if (!el) return;
 const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
 if (bottom) follow.current = true;
 else if (el.scrollTop < lastTop.current - 1) follow.current = false;
 lastTop.current = el.scrollTop;
 setAtBottom(bottom);
 requestWindow();
 };
 useEffect(() => {
 const el = scroller.current;
 if (!el) return;
 const grows = new ResizeObserver(() => { pin(); requestWindow(); });
 for (const child of el.children) grows.observe(child);
 return () => grows.disconnect();
 }, [visible.length, pending?.phase, transcript.busy]);

 const who = cast ? attribute(grouped as any, cast.solo).filter((_, i) => drawn(grouped[i])) : null;
 const lastReply = visible.map(m => m.role).lastIndexOf('assistant');
 const pendingVisible = !!pending && !pendingDelivered(pending, transcript.messages);
 const pendingModel = pending?.model ? voiceModelName(pending.model)
   : selectedVoiceModelName(pending?.voiceLocale ?? 'es-ES', pending?.voiceProfile ?? 'accurate');
 const pendingStatusLabel = pending?.source === 'voice' && pending.phase === 'preparing'
   ? t('chat.voice_preparing_with', { model: pendingModel })
   : pending?.source === 'voice' && pending.phase === 'transcribing'
     ? t('chat.voice_transcribing_with', { model: pendingModel })
     : pending ? t(pending.phase === 'failed' && pending.source === 'voice'
       ? 'chat.pending.voice_failed' : `chat.pending.${pending.phase}`) : '';
 if (!visible.length && !pending && !transcript.busy && !transcript.compacting) {
 if (intro) return <Stack gap={3} h="fill" overflow="scroll-y" className="vesper-chat-transcript">{intro}</Stack>;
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
 <Stack gap={3} h="fill" overflow="scroll-y" className="vesper-chat-transcript" elRef={scroller} onScroll={onScroll}
 onWheel={(e: WheelEvent) => { if (e.deltaY < 0) leave(); }} onTouchMove={leave}
 onKeyDown={(e: KeyboardEvent) => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) leave(); }}
 onPointerDown={(e: PointerEvent) => { if (e.target === scroller.current && !scroller.current?.closest('.vesper-vn')) leave(); }}>
 {onSelect && <SelectionBar scope={scroller} onAct={onSelect} />}
 <Stack w="fill" h="hug" gap={0} elRef={virtualList} className={virtual ? 'vesper-chat-virtualized' : undefined}>
 <Stack w="fill" h={offsets[start]} gap={0} aria-hidden="true" />
 {visible.slice(start, end).map((message, localIndex) => {
 const i = start + localIndex;
 const key = rowKey(message, i);
 return <Stack w="fill" h="hug" gap={0} className="vesper-chat-virtual-row" key={key} data-row-index={i} data-row-key={key}>{
 (() => {
 if ((message as any).role === 'notice') return <Notice key={i} notice={(message as any).notice} />;
 if ((message as any).role === 'custom') {
 const custom = message as any;
 if (custom.customType === 'vesper-canvas') return <CanvasMark key={i} details={custom.details} />;
 if (custom.customType === 'vesper-image') return picture ? <div key={i}>{picture(message)}</div> : null;
 if (custom.customType === 'vesper-system' || custom.customType === 'vesper-comment') return <InsertedLine key={i} kind={custom.customType === 'vesper-system' ? 'system' : 'comment'} text={messageText(message)} />;
 if (custom.customType === 'vesper-said') {
 // A separate-minds stage line: the narrator's (a stage direction), the person's, or a member's reply from its own Pi.
 if (custom.details?.role === 'narrator') return <div key={i} class="vesper-narrator" role="note">🎬 {messageText(message)}</div>;
 const mine = custom.details?.role === 'user';
 const name = mine ? (cast?.you ?? custom.details?.name ?? t('chat.you')) : custom.details?.name || who?.[i]?.name || '';
 const id = custom.details?.id ?? '';
 return (
 <Bubble key={i} tone={mine ? 'user' : 'assistant'} className={custom.entryId ? `vesper-entry-${custom.entryId}` : undefined}>
 <MessageHeader icon={mine ? (cast?.youAvatar ? <Face name={name} src={cast.youAvatar} /> : ROLE_ICON.user) : <Face name={name} src={cast?.faceOf?.(id, message) ?? cast?.avatars[id]} />} who={name}
 time={custom.timestamp ? new Date(custom.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : undefined} />
 <Markdown text={messageText(message)} code={code} />
 </Bubble>
 );
 }
 if (custom.customType === 'vesper-greeting') {
 const name = custom.details?.name || who?.[i]?.name || '';
 return (
 <Bubble key={i} tone="assistant">
 <MessageHeader icon={<Face name={name} src={cast?.avatars[custom.details?.id ?? '']} />} who={name} />
 <Markdown text={resolveMacros(messageText(message), name, cast?.you ?? t('chat.you'))} code={code} />
 </Bubble>
 );
 }
 return null;
 }
 if (message.role === 'bashExecution') return <ShellRun key={i} message={message} live={!message.entryId} />;
 if (message.role!== 'user' && message.role!== 'assistant') return <SummaryMark key={i} message={message} lastCompaction={transcript.lastCompaction} />;
 const kind = kindOf(message, models);
 const live = transcript.busy && i === visible.length - 1;
 const text = messageText(message);
 let asked: Message | undefined;
 if (kind !== 'user') for (let j = i - 1; j >= 0; j--) if (visible[j].role === 'user') { asked = visible[j]; break; }
 const tokens = message.usage?.output;
 const generated = generatedByIndex.get(i) ?? [];
 const headerActions = text && !live ? (
 <MessageActions>
 <CopyButton text={text} />
 {tools?.(message, i === lastReply, who?.[i]?.id ?? null)}
 {(message as any).edited && <MessageMeta title={t('chat.edited_title')}>{t('chat.edited')}</MessageMeta>}
 {(message as any).hidden && <MessageMeta title={t('chat.hidden_title')}>{t('chat.hidden')}</MessageMeta>}
 {kind === 'user' && onEdit && message.entryId &&!transcript.busy && (
 <Button iconOnly size="sm" variant="ghost" icon="edit" title={t('chat.edit')} onClick={() => onEdit(message.entryId!)} />
 )}
 {kind === 'user' && onFork && message.entryId &&!transcript.busy && (
 <Button iconOnly size="sm" variant="ghost" icon="split" title={t('chat.fork_here')} onClick={() => onFork(message.entryId!)} />
 )}
 {kind === 'user' && onRestore && message.entryId && hasCheckpoint?.(message.entryId) &&!transcript.busy && (
 <RestoreButton onClick={() => onRestore(message.entryId!)} preview={previewRestore && (() => previewRestore(message.entryId!))} />
 )}
 {kind!== 'user' && onRegenerate && asked?.entryId &&!transcript.busy && (
 <Button iconOnly size="sm" variant="ghost" icon="refresh" title={t('chat.regenerate')} onClick={() => onRegenerate(asked.entryId!, messageText(asked), imagesOf(asked))} />
 )}
 {kind!== 'user' && onSendToNote && (
 <Button iconOnly size="sm" variant="ghost" icon="note" title={t('chat.send_to_note')} onClick={() => onSendToNote({ markdown: text, entryId: message.entryId })} />
 )}
 {tokens? <MessageMeta title={t('chat.tokens_title')}>{t('chat.tokens', { count: tokens })}</MessageMeta> : null}
 </MessageActions>
 ) : undefined;
 return (
 <Bubble key={i} tone={kind === 'user'? 'user' : kind === 'cloud'? 'cloud' : 'assistant'} live={live} className={[message.entryId && `vesper-entry-${message.entryId}`, (message as any).hidden && 'is-hidden'].filter(Boolean).join(' ') || undefined}>
 <MessageHeader icon={live && kind!== 'user'? <Spinner size={12} /> : kind === 'user' && cast?.youAvatar ? <Face name={cast.you ?? ''} src={cast.youAvatar} /> : who?.[i] ? <Face name={who[i]!.name} src={cast?.faceOf?.(who[i]!.id ?? '', message) ?? cast?.avatars[who[i]!.id ?? '']} /> : ROLE_ICON[kind]} who={kind === 'user'? (cast?.you ?? t('chat.you')) : who?.[i]?.name || (message.model?? 'Pi')}
 time={message.timestamp? new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : undefined}
 timeTitle={message.timestamp? new Date(message.timestamp).toLocaleString() : undefined} actions={headerActions}>
   {live && kind !== 'user' && !blocks(message).some(b => (b.type === 'text' && !!b.text.trim()) || (b.type === 'thinking' && !!b.thinking.trim()) || b.type === 'toolCall') &&
     <span className="vesper-chat-header-status" role="status" aria-live="polite">{t('chat.thinking_live')}</span>}
 </MessageHeader>
 {(() => {
 // Pictures the text names inline stand there; the rest follow the message as before.
 const all = blocks(message);
 const pictures = all.filter((b: any) => b.type === 'image' && b.data);
 const inline = kind === 'user' && pictures.length ? new Set(all.flatMap((b: any) => (b.type === 'text' ? [...placed(b.text, pictures.length)] : []))) : new Set<number>();
 let seen = 0;
 return all.map((block: any, j) => {
 if (block.type === 'image' && block.data && inline.has(++seen)) return null;
 const isLast = j === all.length - 1;
 if (block.type === 'text') {
 if (inline.size && block.text && splitMarkers(block.text, pictures.length).some(p => typeof p === 'number')) return <TextWithPictures key={j} text={block.text} pictures={pictures} onOpenMedia={onOpenMedia} />;
 return kind === 'user'? <PersonText key={j} text={block.text} /> : <Markdown key={j} text={withoutPictureAsk(block.text)} code={code} caret={live && isLast} />;
 }
 if (block.type === 'thinking') {
 const thinkingLive = live && isLast;
 const shouldOpen = thinkingLive? true : expand?.thinking;
 // Durante streaming, el thinking siempre abierto y collapsable
 return (
 <Fragment key={`${j}:${expand?.redraw?? 0}:${thinkingLive? 'live' : 'static'}`}>
 <CollapsibleLine kind="aside" icon="brain" label={thinkingLive? t('chat.thinking_live') : t('chat.thinking')}
 tone={thinkingLive? 'running' : 'neutral'} defaultOpen={shouldOpen}
 onOpenChange={open => { if (!thinkingLive) onRemember?.('thinking', open); }}>
 <div class="vesper-thinking-content">
 <Markdown text={block.thinking || ''} code={code} caret={thinkingLive} />
 </div>
 </CollapsibleLine>
 {thinkingLive && onEndThinking && (
 <Button size="sm" variant="ghost" icon="skip-forward" title={t('chat.end_thinking_title')} onClick={onEndThinking}>{t('chat.end_thinking')}</Button>
 )}
 </Fragment>
 );
 }
 if ((block as any).type === 'notice') return <Notice key={j} notice={block} />;
 if (block.type === 'image') return <MessageImage key={j} block={block} onDraw={onDrawImage} onOpenMedia={onOpenMedia} />;
 if (block.type === 'audio' || block.type === 'video') {
   const src = mediaSource(block);
   return src ? <Button key={j} size="sm" variant="outline" icon="play" onClick={() => onOpenMedia(src)}>
     {block.type === 'audio' ? t('lightbox.audio') : t('lightbox.video')}
   </Button> : null;
 }
 if (block.type === 'toolCall') {
 const toolLive = live && isLast && transcript.tools[block.id]?.status === 'running';
 const shouldOpen = toolLive? true : expand?.tools;
 return (
 <ToolCall key={`${j}:${expand?.redraw?? 0}`} call={block} transcript={transcript} results={results} live={live}
 open={shouldOpen} onOpenChange={open => { if (!toolLive) onRemember?.('tools', open); }}
 onRevert={onRevertTool &&!transcript.busy && revertable?.(block.id)? () => onRevertTool(block.id) : undefined}
 ghost={ghosts?.[block.id]} onFix={onFixTests} />
 );
 }
 return null;
 });
 })()}
 {generated.length > 0 && (
   <div className="vesper-chat-generated-images">
     {generated.map((src, imageIndex) => (
       <MessageImage key={imageIndex} block={{ src }} onDraw={onDrawImage} onOpenMedia={onOpenMedia} />
     ))}
   </div>
 )}
 {message.errorMessage && (message.stopReason === 'aborted' ? <Badge variant="outline">{t('chat.stopped')}</Badge> : <Badge variant="destructive">{message.errorMessage}</Badge>)}

 </Bubble>
 );
 })()
 }</Stack>;
 })}
 <Stack w="fill" h={offsets[visible.length] - offsets[end]} gap={0} aria-hidden="true" />
 </Stack>
 {pendingVisible && pending && (
   <Bubble tone="user" live={pending.phase !== 'failed'} className="vesper-chat-pending-message">
     <MessageHeader icon={pending.phase === 'failed' ? 'warning' : 'user'} who={cast?.you ?? t('chat.you')}>
       <span className={`vesper-chat-header-status is-${pending.phase}`} role="status" aria-live="polite"
         title={pending.error || pendingStatusLabel}>
         {pending.phase !== 'failed' && <Spinner size={12} />}
         <span className="vesper-chat-header-status-label">{pendingStatusLabel}{pending.error ? ` · ${pending.error}` : ''}</span>
       </span>
       {pending.phase === 'failed' && onRetryPending && (pending.source !== 'voice' || canRetryVoice) &&
         <Button size="sm" variant="outline" icon="refresh" onClick={onRetryPending}>
           {t(pending.source === 'voice' ? 'chat.pending.retry_audio' : 'chat.pending.retry')}
         </Button>}
     </MessageHeader>
     {pending.text && <PersonText text={pending.text} />}
   </Bubble>
 )}
 <ChatActivity key={chatId} transcript={transcript} contextTokens={contextTokens} contextWindow={contextWindow} slot={promptSlot} />
 {openedMedia !== null && gallery[openedMedia] && <Lightbox
   src={gallery[openedMedia].src} alt={gallery[openedMedia].alt || t('chat.image')}
   gallery={gallery} galleryIndex={openedMedia} onGalleryIndexChange={setOpenedMedia}
   actions={gallery[openedMedia]?.kind !== 'video' && gallery[openedMedia]?.kind !== 'audio' ? [
     { icon: 'layers', title: t('lightbox.send_comfy_i2i'), onSelect: item => {
       setOpenedMedia(null);
       navigate({ view: 'comfyui', data: { image: item.src, mode: 'i2i' } });
     } },
   ] : []}
   onClose={() => setOpenedMedia(null)} />}
 {!atBottom && (
 <div class="vesper-chat-to-bottom">
 <Button iconOnly icon="arrow-down" title={t('chat.to_bottom')} onClick={toEnd} />
 </div>
 )}
 </Stack>
 );
}
