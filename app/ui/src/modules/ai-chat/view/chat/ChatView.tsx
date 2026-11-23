import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { useActive } from '../../../../activity';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { toast } from '/ui/components/basics/sonner/Sonner.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '/ui/components/basics/context-menu/ContextMenu.tsx';
import { voiceModelName, selectedVoiceModelName } from '/ui/src/shared/voiceModelName.ts';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Lightbox } from '/ui/components/basics/lightbox/Lightbox.tsx';
import { TypographyInlineCode } from '/ui/components/basics/typography/Typography.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { currentLang, errorText, t } from '../../../../i18n';
import { api } from '../../../../api';
import { useChat } from '../../scripts/chat/useChat';
import { selectManualModel } from '../../scripts/chat/modelSelection';
import { PiDialog } from './PiDialog';
import { QuestionCard } from './QuestionCard';
import { ProvidersPanel } from './ProvidersPanel';
import { SendToNoteDialog } from './SendToNoteDialog';
import { ChatPanel } from './ChatPanels';
import { Item, ItemContent, ItemGroup, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { matching, piCommands, runSlash, type Panel, type SlashCommand, vesperCommands } from '../../scripts/chat/commands';
import { StableTranscriptView } from './TranscriptView';
import { ComposerBar, modelKey, QuickAnswer } from './ComposerBar';
import { ChatWorkspacePanels } from './ChatWorkspacePanels';
import { type WorkspacePanel, type WorkspaceDirection } from '../../scripts/chat/workspace';
import { usePlace } from '../../../../place';
import type { Mode } from '../../scripts/chat/mode';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { CodeView, CodeViewAction, type CodeRenderer } from '/ui/components/basics/markdown/Markdown.tsx';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '/ui/components/basics/resizable/Resizable.tsx';
import { useContainerNarrow } from '/ui/components/basics/_shared/useContainerNarrow.tsx';
import { runnable, type CanvasItem } from '../../scripts/canvas/canvas';
import { useCanvas } from '../../scripts/canvas/useCanvas';
import { Canvas } from '../canvas/Canvas';
import { CanvasPicker } from '../canvas/CanvasPicker';
import { StableLiveCanvas } from '../canvas/LiveCanvas';
import type { CanvasComposerContext } from '../canvas/CanvasView';
import { QUICK } from '../../scripts/canvas/files';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { quoteOf, searchSeed, SENDS, type SelectAction } from '../../scripts/chat/selection';
import { messageText } from '../../scripts/chat/missions';
import { imageFor, stateOf } from '../../scripts/chat/avatar';
import { useAvatar } from '../../scripts/chat/useAvatar';
import { useDictation } from '../../../../shared/dictation.ts';
import { VoiceRecorder } from '/ui/components/basics/audio/VoiceRecorder.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { Presence } from '/ui/components/basics/presence/Presence.tsx';
import { AvatarDialog, avatarUrl } from './AvatarDialog';
import { mermaidBlocks } from './Mermaid';
import { visualUIBlocks } from './VisualBlock';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { DraftEditor, QueueList } from './ComposerExtras';
import { ImageEditor } from './ImageEditor';
import { VisualReferencesPanel } from './VisualReferencesPanel';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { useVisualReferences } from '../../scripts/chat/useVisualReferences.ts';
import { visibleVersion, visualPending } from '../../scripts/chat/visualReferences.ts';
import { SimpleImage, ImageAttachment, dataUrlOf } from '/ui/components/basics/image/Image.tsx';
import '/ui/components/basics/image/image.css';
import { collage, imageEl, type Page, pictureOf, toSvg } from '/ui/components/demo_uistudio/toolkits/model.ts';
import { toPng } from '/ui/components/demo_uistudio/toolkits/export.ts';
import { short, visionTokens } from '../../scripts/chat/vision';
import { RestoreDialog } from './RestoreDialog';
import { TimeMachine } from './TimeMachine';
import { isLgtm, type Review, ReviewCard } from './ReviewCard';
import type { Ghost } from './ToolCallView';
import { ContextTank } from './ContextTank';
import { tank } from '../../scripts/chat/tank';
import { addSpent, isLocal, prefs as routerPrefs, route, type RouterPrefs, savePrefs, score, scores, spentToday, turnCost, weigh } from '../../scripts/chat/router';
import { tokenUse } from '../../scripts/chat/transcript';
import type { Slot } from '../../scripts/chat/pulse.ts';
import { pendingDelivered, type PendingSend, type PendingSendPhase } from '../../scripts/chat/pendingSend.ts';
import { useCheckpoints } from '../../scripts/chat/useCheckpoints';
import { editedToolIds, editedTurn, readableDiff } from '../../scripts/chat/checkpoints';
import { finishedEdits } from '../../scripts/chat/ghost';
import { type Link, onNavigate, takeLink } from '../../../../navigate';
import { useCast } from '../../scripts/characters/useCast';
import { CastBar, CastSheet, castView, GreetingCard } from '../characters/Cast';
import { VnStage } from '../characters/VnStage';
import { MindLive, SpectateBar, useVnSound, VnChoices } from '../characters/VnExtras';
import { InsertMenu, MessageTools } from './MessageTools';
import { PictureLine, PicturesMenu, usePictures } from '../characters/Pictures';
import { chatThinking } from '../../scripts/chat/thinking.ts';
import { autoPicture, captionLine, drewOnItsOwn, repliesSincePicture, sceneKey, setAutoWhy, wantsPicture, withinBudget } from '../../scripts/characters/imagine';
import { pictureAsk } from '../../scripts/characters/pictureAsk.ts';
import { fileUrl } from '../../scripts/characters/useLibrary.ts';
import { caption as describe } from '../../scripts/characters/images';
import { lastSaid, textOf } from '../../scripts/characters/group';
import { emotionOf, isStrong, moodOf } from '../../scripts/characters/sprites';
import { strained, useStatus } from '../../../footer/scripts/status';

/** Links already taken in (every open chat hears each one; the first takes it). */
const handledLinks = new WeakSet<Link>();
import { printTranscript } from '../../scripts/chat/print';
import { filmHtml, frames } from '../../scripts/chat/film';
import { isDuelFolder, takeDuel } from '../../scripts/chat/duel';
import { loopRounds } from '../../scripts/chat/loop';
import { slotWait } from '../../scripts/chat/pulse';
import { sprintNote } from '../../../focus/scripts/focus';
import { DuelCompare, DuelStart } from './DuelDialog';

/** An image drawn on keeps its board (`drawing`, opened again as layers) and
 *  what was drawn, in words (`notes`); `about` says what the picture itself is
 *  (a collage: where each image went). Both go with the message. */
type Attachment = {
  name: string; image?: { type: 'image'; data: string; mimeType: string }; text?: string;
  size?: { w: number; h: number }; drawing?: Page[]; notes?: string[]; about?: string[];
  /** The picture's chip in the composer text, when it was put inline. */
  id?: string;
};
const sizeOf = (src: string) => new Promise<{ w: number; h: number }>(done => {
  const img = new Image();
  img.onload = () => done({ w: img.naturalWidth, h: img.naturalHeight });
  img.onerror = () => done({ w: 0, h: 0 });
  img.src = src;
});

// Images go to Pi as images; any other file is read as text into the message.
function readAttachment(file: File): Promise<Attachment> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onerror = () => fail(reader.error);
    if (file.type.startsWith('image/')) {
      reader.onload = async () => {
        const src = String(reader.result);
        done({ name: file.name, image: { type: 'image', data: src.split(',')[1], mimeType: file.type }, size: await sizeOf(src) });
      };
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => done({ name: file.name, text: String(reader.result) });
      reader.readAsText(file);
    }
  });
}

// The unsent text is saved (debounced) so it waits on any device.
const DRAFT_SAVE_MS = 700;

export function ChatView({ chatId, initialDraft, onDraft, onNewChat, onRename, chatMode, onChatMode, workspace, onWorkspace, onNewChatIn, onSearchSessions, onSent, onOpenChats }: {
  chatId: string; initialDraft: string; onDraft: (draft: string) => Promise<unknown>; onNewChat: () => void; onRename: (title: string) => Promise<unknown>;
  chatMode: Mode | null; onChatMode: (mode: Mode | '') => Promise<unknown>;
  workspace: string | null; onWorkspace: (path: string) => Promise<unknown>; onNewChatIn: (path: string) => Promise<unknown>; onSearchSessions?: (query: string) => void;
  /** Duo: what the person sent here also goes to the other chats of the grid. */
  onSent?: (text: string) => void;
  /** Chats to show (a duel's contestants in the grid, or back to the chat a duel came from). */
  onOpenChats?: (chatIds: string[]) => void;
}) {
  const isActive = useActive();
  const chat = useChat(chatId, text => setDraft(text));
  // A keystroke must not rescan the entire conversation for usage statistics.
  const transcriptUsage = useMemo(() => tokenUse(chat.transcript.messages), [chat.transcript.messages]);
  const visualRounds = useMemo(() => loopRounds(chat.transcript.messages), [chat.transcript.messages]);
  // Feed the transcript's progress line from PulseClock's existing provider probe.
  const [promptSlot, setPromptSlot] = useState<Slot | null>(null);
  useEffect(() => setPromptSlot(null), [chatId]);
  const [pendingSend, setPendingSend] = useState<PendingSend | null>(null);
  const pendingRef = useRef<PendingSend | null>(null);
  const pendingSequence = useRef(0);
  const beginPending = (text: string, phase: PendingSendPhase, source?: 'voice'): number => {
    const next: PendingSend = { id: ++pendingSequence.current, text, phase, source,
      userCount: chat.transcript.messages.filter(message => message.role === 'user').length };
    pendingRef.current = next;
    setPendingSend(next);
    return next.id;
  };
  const updatePending = (id: number, change: Partial<PendingSend>) => {
    if (pendingRef.current?.id !== id) return;
    const next = { ...pendingRef.current, ...change };
    pendingRef.current = next;
    setPendingSend(next);
  };
  const clearPending = (id?: number) => {
    if (!pendingRef.current || (id !== undefined && pendingRef.current.id !== id)) return;
    pendingRef.current = null;
    setPendingSend(null);
  };
  useEffect(() => {
    if (pendingDelivered(pendingRef.current, chat.transcript.messages)) clearPending();
  }, [chat.transcript.messages, pendingSend]);
  // Going back to a message (edit / fork) asks whether the folder goes back
  // too when that message has a checkpoint; ⟲ restores the files alone.
  const checkpoints = useCheckpoints(chatId, chat.transcript);
  const [goingBack, setGoingBack] = useState<{ entryId: string; then?: 'edit' | 'fork' } | null>(null);
  // A restore's undo covers what it covered: the whole folder, or a tool's file.
  const [restored, setRestored] = useState<{ count: number; undo: string; paths: string[] } | null>(null);
  const [reverting, setReverting] = useState<string | null>(null);
  const [timeOpen, setTimeOpen] = useState(false);
  const [duel, setDuel] = useState<'start' | 'sandbox' | 'compare' | null>(null);
  // Files put back count against the model that wrote them (the router's history).
  useEffect(() => { if (restored) score(modelKey(chat.piState?.model), false); }, [restored]);
  // A turn that changed files, when it ends: reviewed by the local model (this device can turn it off),
  // then written down on the project's memory page (after the review: one local model call at a time).
  const [review, setReview] = useState<Review | null>(null);
  // Preserve the existing default and the user's persisted choice: the only
  // review toggle lives in ReviewCard and must stay reachable without settings.
  const [autoReview, setAutoReview] = useState(() => { try { return localStorage.getItem('vesper.chat.review') !== 'off'; } catch { return true; } });
  const reviewedBusy = useRef(false);
  useEffect(() => {
    const ended = reviewedBusy.current && !chat.transcript.busy;
    reviewedBusy.current = chat.transcript.busy;
    if (!ended) return;
    const turnModel = modelKey(chat.piState?.model);
    addSpent(turnCost(chat.transcript.messages));
    const messages = chat.transcript.messages;
    const ids = editedToolIds(messages);
    if (!ids.length) return;
    const entry = editedTurn(messages);
    const legacy = entry ? checkpoints.byMessage.get(entry) : undefined;
    const user = [...messages].reverse().find(m => m.role === 'user');
    const request = typeof user?.content === 'string' ? user.content
      : user?.content?.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n');
    void (async () => {
      const commits = legacy ? [legacy.id] : await checkpoints.reviewIds(ids);
      const [first, ...extra] = commits;
      if (!first) return;
      const lang = currentLang();
      const writeDown = () => checkpoints.remember(first, lang, extra, request).catch(() => {});
      if (!autoReview) { await writeDown(); return; }
      setReview({ status: 'loading' });
      try {
        const r = await checkpoints.review(first, lang, extra);
        if (!r.empty) score(turnModel, isLgtm(r.review));
        setReview(r.empty ? null : { status: 'done', text: r.review });
      } catch (e: any) {
        setReview({ status: 'error', code: e?.code ?? String(e) });
      } finally { await writeDown(); }
    })();
  }, [chat.transcript.busy]);
  // Each edit / write that finishes while the chat is open runs its file's tests (a failing one turns the tool red).
  const [ghosts, setGhosts] = useState<Record<string, Ghost>>({});
  const ghostSeen = useRef(new Set<string>());
  useEffect(() => {
    for (const { id, path } of finishedEdits(chat.transcript.tools, ghostSeen.current)) {
      ghostSeen.current.add(id);
      const set = (ghost: Ghost | null) => setGhosts(({ [id]: _, ...rest }) => (ghost ? { ...rest, [id]: ghost } : rest));
      set({ status: 'running' });
      api<Ghost | { status: 'none' }>(`/ai-chat/chats/${chatId}/tests`, { path })
        .then(r => { if (r.status === 'pass' || r.status === 'fail') score(modelKey(chat.piState?.model), r.status === 'pass'); set(r.status === 'none' ? null : r); }, (e: any) => set({ status: 'error', output: errorText(e?.code ?? String(e)) }));
    }
  }, [chat.transcript.tools]);
  const backTo = (entryId: string, then: 'edit' | 'fork') => {
    if (checkpoints.byMessage.has(entryId)) setGoingBack({ entryId, then });
    else (then === 'edit' ? chat.edit(entryId) : chat.fork(entryId)).catch(() => {});
  };
  const [draft, setDraftState] = useState(initialDraft);
  const [canvasContext, setCanvasContext] = useState<CanvasComposerContext | null>(null);
  const [canvasEditMode, setCanvasEditMode] = useState<'edit' | 'suggest' | 'variants'>('edit');
  const [canvasThink, setCanvasThink] = useState(false);
  const [canvasLocked, setCanvasLocked] = useState(true);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const pendingDraft = useRef<string | null>(null);
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const saveDraft = useRef(onDraft);
  saveDraft.current = onDraft;
  const flushDraft = () => {
    if (pendingDraft.current === null) return;
    const text = pendingDraft.current;
    pendingDraft.current = null;
    // Serialize saves so a slow older response cannot overwrite the latest draft.
    saveChain.current = saveChain.current.then(() => saveDraft.current(text)).catch(() => {});
  };
  const setDraft = (text: string) => {
    setDraftState(text);
    pendingDraft.current = text;
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flushDraft, DRAFT_SAVE_MS);
  };
  // Closing a chat before the debounce expires must not discard its last draft.
  useEffect(() => () => { clearTimeout(saveTimer.current); flushDraft(); }, []);
  // A chat played with a character or a group: who is in it, the greeting, who answers.
  const cast = useCast(chatId, chat, draft);
  useVnSound(cast);
  // The message tools (pi-extension/messages.ts) change Pi's tree: the transcript is read again after.
  const act = (command: Record<string, unknown>) => chat.run(command).then(r => { chat.reload().catch(() => {}); return r; });
  const castSpeaker = cast.character?.id ?? cast.current.id ?? null;
  const impersonate = () => {
    const recent = chat.transcript.messages.filter((m: any) => m.role === 'user' || m.role === 'assistant').slice(-8)
      .map((m: any) => `${m.role === 'user' ? (cast.you || t('chat.you')) : (cast.character?.name ?? 'Assistant')}: ${textOf(m)}`).join('\n\n');
    return api<{ text: string }>('/ai-chat/impersonate', { text: recent, user: cast.you || t('chat.you'), name: cast.character?.name ?? '' })
      .then(r => { if (r.text) setDraft(r.text); });
  };
  const [castOpen, setCastOpen] = useState(false);
  const [models, setModels] = useState<any[]>([]);
  const [providersOpen, setProvidersOpen] = useState(false);
  const [sending, setSending] = useState<{ markdown: string; entryId?: string } | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState<{ key: string; params?: Record<string, string | number> } | null>(null);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [picked, setPicked] = useState(0);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const visual = useVisualReferences(chatId);
  const [visualNotice, setVisualNotice] = useState('');
  const pics = usePictures({ chatId, cast, chat, act, onNotice: text => setNotice({ key: 'chars.failed', params: { error: text } }), setDraft: text => setDraft(text), draft });
  /** A picture in my message described, and the picture replaced by what it shows (fewer tokens every turn). */
  const describeInMessage = async (message: any) => {
    const image = (Array.isArray(message.content) ? message.content : []).find((b: any) => b?.type === 'image');
    if (!image) return;
    const said = await describe({ data: `data:${image.mimeType};base64,${image.data}` });
    const line = captionLine(cast.settings?.images?.caption.template ?? '', said, cast.you || t('chat.you'), cast.character?.name ?? '');
    const text = (Array.isArray(message.content) ? message.content : []).filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('\n');
    await act({ type: 'message-edit', targetId: message.entryId, text: text ? `${text}\n${line}` : line, images: false });
  };
  // The machine under heavy load (a game, a build): what would draw or read on its own waits.
  const heavy = strained(useStatus());
  // A new chapter paints its place, when the person asked for it.
  useEffect(() => {
    if (!cast.chapter || cast.chapter.kind === 'end' || !cast.settings?.images?.auto_scene) return;
    if (heavy) { setNotice({ key: 'pics.auto_paused' }); return; }
    pics.paintScene().catch(() => {});
  }, [cast.chapter?.at]);
  // Pictures as the chat goes on (SillyTavern's, on its own): after a reply, once the director has read it,
  // a selfie on a strong moment or one every N replies.
  const autoDue = useRef(false);
  /** The chapter (a new place) the last picture on its own was drawn in. */
  const drawnInChapter = useRef<number | null>(null);
  /** The scene the last picture on its own was drawn in (place, chapter, strong feeling). */
  const lastScene = useRef('');
  useEffect(() => {
    if (chat.transcript.busy) { autoDue.current = true; return; }
    if (!autoDue.current || !cast.active || cast.minds || cast.reading.length) return;
    const timer = setTimeout(() => {
      autoDue.current = false;
      // The person's picture settings as this chat has them (its writer, its ceiling).
      const s = pics.s;
      const newPlace = Boolean(cast.chapter && cast.chapter.kind !== 'end' && cast.chapter.at !== drawnInChapter.current);
      // Written by the character: a picture only when its reply asked for one (<image>), with its words.
      const own = s?.writer === 'character' && (s.auto_every ?? 0) > 0;
      const reply: any = [...chat.transcript.messages].reverse().find((m: any) => m.role === 'assistant');
      const asked = own ? pictureAsk(Array.isArray(reply?.content) ? reply.content.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('\n') : String(reply?.content ?? '')) : null;
      // Its picture tool (send_picture) draws on its own: nothing more to draw here.
      const byTool = s?.writer === 'tool' && (s.auto_every ?? 0) > 0;
      const mode = byTool ? null : own ? (asked ? 'raw_last' : null) : s ? autoPicture(s, repliesSincePicture(chat.transcript.messages as any), isStrong(cast.current.emotion), newPlace) : null;
      // Why, every time: the 📸 chip says it ("no" is never left unexplained).
      const why = (key: string) => setAutoWhy(key);
      if (byTool) { why('pics.why_tool'); return; }
      if (!mode) { why(own ? 'pics.why_not_asked' : (s?.auto_every ?? 0) > 0 ? 'pics.why_not_due' : 'pics.why_off'); return; }
      if (pics.drawing) { why('pics.why_busy'); return; }
      // Only when the scene changes (a setting): the same place, chapter and feeling get no new picture.
      const scene = sceneKey(cast.current.place ?? '', cast.chapter?.at, isStrong(cast.current.emotion) ? cast.current.emotion : '');
      if (s?.auto_on_change && !own && scene === lastScene.current) { why('pics.why_same_scene'); return; }
      if (heavy) { setNotice({ key: 'pics.auto_paused' }); why('pics.why_heavy'); return; }
      if (!withinBudget(s?.auto_per_hour ?? 0)) { setNotice({ key: 'pics.auto_budget' }); why('pics.why_budget'); return; }
      drewOnItsOwn();
      drawnInChapter.current = cast.chapter?.at ?? null;
      lastScene.current = scene;
      why('pics.why_drawn');
      pics.imagine(mode, asked ?? '', 'auto');
    }, 1500);
    return () => clearTimeout(timer);
  }, [chat.transcript.busy, cast.reading.length, cast.current.entryId]);
  // Restore only this API model's native Pi effort. A llama.cpp budget is
  // independently restored in useChat, and must never become a Codex setting.
  useEffect(() => {
    const model = chat.piState?.model;
    const level = chat.piState?.thinkingLevel;
    if (chat.reasoningBackend !== 'api' || !level || !model?.reasoning) return;
    const key = `${model.provider}/${model.id}`;
    const want = chatThinking(chatId, key) ?? cast.character?.data.thinking;
    if (!want || want === level || !chat.reasoningLevels.includes(want)) return;
    chat.run({ type: 'provider', operation: 'reasoning', level: want, provider: model.provider, modelId: model.id })
      .then(chat.refreshState, () => {});
  }, [chat.reasoningBackend, chat.reasoningLevels.join(','), chat.piState?.model?.provider, chat.piState?.model?.id, chat.piState?.thinkingLevel, chatId, cast.character?.data.thinking]);
  // A picture attached is described as it comes in (SillyTavern's auto-captioning); `replace` sends the words instead.
  const captioned = useRef(new Set<string>());
  useEffect(() => {
    const c = cast.settings?.images?.caption;
    if (!c?.auto) return;
    if (heavy && attachments.some(a => a.image)) { setNotice({ key: 'pics.auto_paused' }); return; }
    for (const a of attachments) {
      const key = `${a.name}:${a.image?.data.length ?? 0}`;
      if (!a.image || captioned.current.has(key)) continue;
      captioned.current.add(key);
      pics.describeData(`data:${a.image.mimeType};base64,${a.image.data}`).then(line => {
        if (line && c.replace) setAttachments(list => list.filter(x => x !== a));
      });
    }
  }, [attachments.length]);
  const [bigEditor, setBigEditor] = useState(false);
  const [preview, setPreview] = useState(false);
  // Ctrl+T / Ctrl+O, as in Pi: open every thinking block / every tool call.
  // Whether thinking and tool lines are born open: the person's last choice
  // (Aurora's), kept in this browser. Opening or closing one line sets it for
  // the next ones; Ctrl+T / Ctrl+O set it and put every line back to it.
  const [expand, setExpand] = useState<{ thinking: boolean; tools: boolean }>(() => {
    try { return { thinking: false, tools: false, ...JSON.parse(localStorage.getItem('vesper.chat.open') ?? '{}') }; } catch { return { thinking: false, tools: false }; }
  });
  const [redraw, setRedraw] = useState(0);
  const remember = (kind: 'thinking' | 'tools', open: boolean) => setExpand(x => {
    const next = { ...x, [kind]: open };
    try { localStorage.setItem('vesper.chat.open', JSON.stringify(next)); } catch { /* storage off: this visit only */ }
    return next;
  });
  // ↑ / ↓ on an empty composer walk back through what the person sent.
  const [recall, setRecall] = useState(-1);
  // Assistant streaming never changes the recall list. Don't rebuild every
  // previous user prompt on each token or on unrelated composer keystrokes.
  let newestSent: (typeof chat.transcript.messages)[number] | undefined;
  for (let i = chat.transcript.messages.length - 1; i >= 0; i--) {
    if (chat.transcript.messages[i].role === 'user') { newestSent = chat.transcript.messages[i]; break; }
  }
  const sentTexts = useMemo(() => chat.transcript.messages.filter(m => m.role === 'user')
    .map(m => (typeof m.content === 'string' ? m.content : m.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n'))).filter(Boolean).reverse(),
    [chatId, newestSent]);
  // The attached image open in the lightbox (its edit replaces it).
  const [viewing, setViewing] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const attach = async (files: FileList | File[] | null, ids?: string[]) => {
    const read = await Promise.all([...(files ?? [])].map(readAttachment));
    setAttachments(list => [...list, ...read.map((a, i) => (ids?.[i] ? { ...a, id: ids[i] } : a))]);
  };
  // The pictures inline in the draft, in the order they stand in its text ([image 1], [image 2]...).
  const [inlineOrder, setInlineOrder] = useState<string[]>([]);
  const attachedRef = useRef<Attachment[]>([]);
  attachedRef.current = attachments;
  const linked = (a: Attachment) => !!a.id && inlineOrder.includes(a.id);
  // What goes to the model: the inline pictures as the text lists them, then any that were attached apart.
  const inOrder = (list: Attachment[]) => [...inlineOrder.flatMap(id => list.filter(a => a.id === id)), ...list.filter(a => !linked(a))];
  // An image being drawn on (ImageEditor): an attachment (its index, replaced
  // on save) or one from the transcript (a copy, attached on save).
  const [drawing, setDrawing] = useState<{
    src: string; index?: number; pages?: Page[];
    referenceId?: string; purpose?: 'annotation' | 'edit'; referenceVersion?: number;
  } | null>(null);
  const pinAttachmentAsVisual = async (attachment: Attachment) => {
    if (!attachment.image) return;
    try {
      await visual.add(attachment.name, {
        image: attachment.image, pages: attachment.drawing,
        notes: attachment.notes, size: attachment.size,
      });
      setAttachments(list => list.filter(a => a !== attachment));
      setVisualNotice(t('chat.visual.pinned'));
    } catch (err: any) { setVisualNotice(String(err?.message ?? err)); }
  };
  const addVisualFiles = async (files: FileList | null) => {
    try {
      for (const file of Array.from(files ?? [])) {
        if (!file.type.startsWith('image/')) continue;
        const attachment = await readAttachment(file);
        if (attachment.image) await visual.add(file.name, {
          image: attachment.image, size: attachment.size,
        });
      }
      setVisualNotice('');
    } catch (err: any) { setVisualNotice(String(err?.message ?? err)); }
  };
  const replaceVisual = async (id: string, file: File) => {
    try {
      const attachment = await readAttachment(file);
      if (!attachment.image) return;
      const changed = await visual.replace(id, { image: attachment.image, size: attachment.size });
      setVisualNotice(t(changed ? 'chat.visual.saved' : 'chat.visual.unchanged'));
    } catch (err: any) { setVisualNotice(String(err?.message ?? err)); }
  };
  const editVisual = (id: string, purpose: 'annotation' | 'edit') => {
    const ref = visual.refs.find(r => r.id === id);
    if (!ref) return;
    const v = visibleVersion(ref);
    setDrawing({ src: dataUrlOf(v.image), pages: v.pages ? structuredClone(v.pages) : undefined, referenceId: id, referenceVersion: ref.current, purpose });
  };
  const createVisualCanvas = async () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1024; canvas.height = 768;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      const image = { type: 'image' as const, mimeType: 'image/png', data: canvas.toDataURL('image/png').split(',')[1] };
      const ref = await visual.add(t('chat.visual.blank_name'), { image, size: { w: 1024, h: 768 } });
      setDrawing({ src: dataUrlOf(image), referenceId: ref.id, referenceVersion: ref.current, purpose: 'edit' });
    } catch (err: any) { setVisualNotice(String(err?.message ?? err)); }
  };
  // Several images as one picture, side by side: one image costs the model
  // fewer tokens than many. Their marks go along; their boards do not.
  /** What the images cost apart and combined (estimates): combining pays off
   *  with big ones (the size cap applies once), not with small ones (margins). */
  const combineCost = () => {
    const sizes = attachments.filter(a => a.image && a.size?.w).map(a => a.size!);
    const places = collage(sizes);
    const w = Math.max(0, ...sizes.map((s, i) => places[i].x + s.w)), h = Math.max(0, ...sizes.map((s, i) => places[i].y + s.h));
    return { apart: short(sizes.reduce((n, s) => n + visionTokens(s.w, s.h), 0)), together: short(visionTokens(w, h)) };
  };
  const combine = async () => {
    const pictures = attachments.filter(a => a.image);
    const sizes = await Promise.all(pictures.map(a => (a.size?.w ? Promise.resolve(a.size) : sizeOf(dataUrlOf(a.image!)))));
    const places = collage(sizes);
    const els = pictures.map((a, i) => imageEl(dataUrlOf(a.image!), sizes[i].w, sizes[i].h, places[i]));
    const picture = pictureOf(els);
    const blob = await toPng(toSvg(picture.els, '#ffffff', '#000000', picture.area));
    const src = await new Promise<string>(done => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.readAsDataURL(blob); });
    const notes = pictures.flatMap((a, i) => [`image ${i + 1} (${a.name}) at (${places[i].x}, ${places[i].y}), ${sizes[i].w}×${sizes[i].h}`, ...(a.notes ?? []).map(n => `  in image ${i + 1}: ${n}`)]);
    const collaged: Attachment = { name: 'collage.png', image: { type: 'image', data: src.split(',')[1], mimeType: 'image/png' }, size: await sizeOf(src), about: notes };
    setAttachments(list => [...list.filter(a => !a.image), collaged]);
  };
  // A picture sent from UI Studio's board ("Send to chat") becomes an attachment, once; words with it join the draft.
  useEffect(() => {
    const picture = (link: Link) => typeof link.data?.image === 'string' && link.data.image.startsWith('data:image/');
    const take = (link: Link | null) => {
      if (!link || !picture(link) || handledLinks.has(link)) return;
      handledLinks.add(link);
      if (link.input) setDraftState(d => { const next = d.trim() ? `${d}\n\n${link.input}` : link.input!; onDraft(next).catch(() => {}); return next; });
      const src = link.data!.image!;
      const [head, data] = src.split(',');
      sizeOf(src).then(size => setAttachments(list => [...list, { name: 'drawing.png', image: { type: 'image', data, mimeType: /data:([^;]+)/.exec(head)![1] }, size }]));
    };
    take(takeLink('ai-chat', picture));
    return onNavigate(take);
  }, []);
  // The composer is the inline editor (a div), not a textarea.
  const focusComposer = () => (form.current?.querySelector('.vesper-inline-editor') as HTMLElement | null)?.focus();
  const slash = () => {
    setDraft(draft.startsWith('/') ? draft : `/${draft}`);
    focusComposer();
  };
  // The catalog plus Pi's own commands, once Pi is up for this chat.
  useEffect(() => {
    if (!chat.piState) return;
    Promise.all([vesperCommands(), piCommands(chat)]).then(([ours, pis]) => setCommands([...ours, ...pis]));
  }, [chat.piState === null]);
  const suggestions = matching(draft, commands);

  // A duel contestant's first ask waits for its Pi: then its model, then the ask.
  useEffect(() => {
    const start = chat.piState && takeDuel(chatId);
    if (!start) return;
    chat.run({ type: 'set_model', provider: start.provider, modelId: start.modelId }).then(() => chat.refreshState()).catch(() => {})
      .then(() => chat.send(start.text)).catch(() => {});
  }, [chat.piState === null]);
  const loadModels = () => chat.run({ type: 'get_available_models' }).then(d => setModels(d.models ?? []), () => {});
  useEffect(() => { if (chat.piState) loadModels(); }, [chat.piState === null]);

  const [router, setRouter] = useState(routerPrefs);
  const onRouter = (next: Partial<RouterPrefs>) => { savePrefs(next); setRouter(routerPrefs()); };
  // A model picked by hand turns "Auto" off; a cloud one becomes the one "Auto" uses for big work.
  const pickModel = async (key: string) => {
    const model = models.find(m => modelKey(m) === key);
    if (!model) return;
    await selectManualModel(chat, model.provider, model.id);
    onRouter({ on: false, ...(isLocal(model) ? {} : { cloud: key }) });
  };
  /** "Auto": the model this message deserves, switched to before it goes (never mid-turn). */
  const autoModel = async (text: string, files: string[], visualSizes: { w: number; h: number }[] = [], visualCount = 0) => {
    const sizes = [...attachments.flatMap(a => (a.size?.w ? [a.size] : [])), ...visualSizes];
    const images = attachments.filter(a => a.image).length + visualCount;
    const needed = tank({ context: transcriptUsage.context, text, files, images: sizes }).after;
    const choice = route({ models, current: chat.piState?.model, cloud: router.cloud, weight: weigh({ text, files: files.join('').length, images }), needed, images: images > 0, spent: spentToday(), budget: router.budget, scores: scores() });
    if (!choice || modelKey(choice.model) === modelKey(chat.piState?.model)) return;
    await chat.run({ type: 'set_model', provider: choice.model.provider, modelId: choice.model.id });
    await chat.refreshState();
    setNotice({ key: `chat.router_${choice.why}`, params: { model: choice.model.name ?? choice.model.id } });
  };
  /** The conversation as a film (scripts/chat/film.ts), each turn ending on what it changed, downloaded as one HTML file. */
  const recordFilm = async () => {
    const messages = chat.transcript.messages;
    const turns = messages.flatMap(m => (m.role === 'user' && m.entryId && checkpoints.byMessage.has(m.entryId) ? [{ entry: m.entryId, from: checkpoints.byMessage.get(m.entryId)!.id }] : []));
    const diffs = new Map<string, string>();
    await Promise.all(turns.map((turn, i) => checkpoints.turn(turn.from, turns[i + 1]?.from).then(r => diffs.set(turn.entry, r.diff), () => {})));
    const title = document.title || 'vesper';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([filmHtml(title, frames(messages, diffs))], { type: 'text/html' }));
    link.download = `${title.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'chat'}.film.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  };
  const [translationTarget, setTranslationTarget] = useState<'en' | 'es'>(() =>
    localStorage.getItem('vesper:translate:target') === 'es' ? 'es' : 'en');
  const [translateAuto, setTranslateAuto] = useState(false);
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translationOriginal, setTranslationOriginal] = useState<string | null>(null);
  const translateDraft = async (value: string, target: 'en' | 'es') => {
    const response = await fetch('/api/ai-chat/voice/translate', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: value, source: target === 'en' ? 'es' : 'en', target }),
    });
    if (!response.ok) throw new Error('translation_failed');
    const data = await response.json();
    if (typeof data.text !== 'string' || !data.text.trim()) throw new Error('translation_empty');
    return data.text as string;
  };
  const translateNow = async () => {
    if (translationBusy || !draft.trim()) return;
    const original = draft;
    setTranslationBusy(true);
    try {
      const translated = await translateDraft(original, translationTarget);
      if (draftNow.current !== original) return;
      setTranslationOriginal(original);
      setDraft(translated);
    } catch {
      toast.error(t('chat.translation_failed'));
    } finally { setTranslationBusy(false); }
  };
  const submit = async (later: 'steer' | 'followUp' = 'steer', transcribed?: string) => {
    // The speech bar's Send has already created a visible transcription placeholder.
    const voicePending = pendingRef.current?.phase === 'transcribing' ? pendingRef.current.id : null;
    if (voicePending !== null) updatePending(voicePending, { phase: 'preparing', text: transcribed ?? draft });
    // Never send an incomplete or uncommitted visual state to Pi.
    if (visual.enabled && (!visual.ready || visual.error)) {
      setVisualNotice(visual.error || t('chat.visual.loading'));
      if (voicePending !== null) updatePending(voicePending, { phase: 'failed' });
      return;
    }
    if (visual.enabled) {
      try { await visual.flush(); }
      catch (err: any) {
        setVisualNotice(String(err?.message ?? err));
        if (voicePending !== null) updatePending(voicePending, { phase: 'failed' });
        return;
      }
    }
    setRecall(-1);
    setPreview(false);
    let text = (transcribed ?? draft).trim();
    if (translateAuto && text && !/^[!/]/.test(text)) {
      if (translationBusy) return;
      setTranslationBusy(true);
      try { text = await translateDraft(text, translationTarget); }
      catch {
        toast.error(t('chat.translation_send_failed'));
        if (voicePending !== null) updatePending(voicePending, { phase: 'failed' });
        return;
      }
      finally { setTranslationBusy(false); }
    }
    const visualPayload = visual.enabled && visual.ready ? visual.build() : { context: '', images: [], sent: [] };
    const visualChangesPending = visual.enabled && visual.refs.some(visualPending);
    if (!text && !attachments.length && !visualChangesPending) {
      if (voicePending !== null) clearPending(voicePending);
      // An empty send in a character chat: the next one speaks (a new chat: its greeting goes in).
      if (cast.active && !chat.transcript.busy) cast.nudge().catch(err => setNotice({ key: 'chars.failed', params: { error: String(err?.code ?? err) } }));
      return;
    }
    // The normal composer now sends a scoped Canvas instruction. Keep the
    // Canvas's own send pipeline: locks, selected lines, annotations and shots.
    // Attachments and Talk with Images continue through the regular chat path.
    if (panelOpen && panelKind === 'canvas' && live.open && live.canvas && !canvas && canvasContext && text
        && !attachments.length && !visualPayload.images.length && !visualChangesPending && !text.startsWith('!') && !text.startsWith('/')) {
      if (canvasContext.readOnly) { toast.error(t('canvas.back_to_now')); if (voicePending !== null) clearPending(voicePending); return; }
      if (voicePending !== null) clearPending(voicePending);
      setDraft('');
      canvasContext.send(text, canvasEditMode, canvasThink, canvasLocked);
      onSent?.(text);
      return;
    }
    // SillyTavern's interactive mode: "send me a picture of…" is answered with a picture, not words.
    const asked = cast.active && !cast.minds && !attachments.length && cast.settings?.images?.interactive !== false ? wantsPicture(text) : null;
    if (asked) {
      if (voicePending !== null) clearPending(voicePending);
      setDraft('');
      act({ type: 'message-insert', kind: 'user', text, name: cast.you }).then(() => pics.imagine(asked.mode, asked.subject)).catch(() => {});
      return;
    }
    setDraft('');
    setNotice(null);
    // `!command` runs in the chat's folder and its output joins the context; `!!command` stays out of it.
    const shell = /^(!!?)\s*(\S[\s\S]*)$/.exec(text);
    if (shell && !attachments.length) {
      if (voicePending !== null) clearPending(voicePending);
      chat.bash(shell[2], shell[1] === '!!').catch(() => setDraft(text));
      return;
    }
    if (text.startsWith('/')) {
      if (voicePending !== null) clearPending(voicePending);
      try {
        const outcome = await runSlash(chat, text, { chatId, newChat: onNewChat, rename: onRename });
        if (outcome !== undefined) {
          if (outcome && 'panel' in outcome) setPanel(outcome.panel);
          else if (outcome && 'notice' in outcome) setNotice({ key: outcome.notice, params: outcome.params });
          return;
        }
      } catch {
        setDraft(text);
        return;
      }
    }
    const sent = inOrder(attachments);
    const files = sent.filter(a => a.text !== undefined).map(a => `\n\n${a.name}:\n\`\`\`\n${a.text}\n\`\`\``).join('');
    const images = [...sent.flatMap(a => (a.image ? [a.image] : [])), ...visualPayload.images];
    // What was drawn on an image, in words: the model sees pixels, these say where.
    const marks = sent.map(a => [...(a.about ?? []), ...(a.notes ?? [])]).map((lines, i) => (lines.length ? `\n\n[${t('chat.image_marks', { name: sent[i].name })}]\n${lines.map(n => `- ${n}`).join('\n')}` : '')).join('');
    // A local bubble confirms the click even while routing or Pi cold-starts.
    // Busy chats already expose their queued messages in QueueList.
    const pendingId = chat.transcript.busy || cast.minds ? null
      : voicePending !== null ? voicePending
      : beginPending(text, chat.piState ? 'preparing' : 'connecting');
    if (pendingId !== null) updatePending(pendingId, { text, phase: chat.piState ? 'preparing' : 'connecting' });
    else if (voicePending !== null) clearPending(voicePending);
    setAttachments([]);
    // In a Focus sprint, the chat hears once what the person is on, so its help fits.
    const focusTask = sprintNote(chatId);
    const onTask = focusTask ? `\n\n(${t('focus.told_pi', { task: focusTask })})` : '';
    // Canvas mode: the model hears what the person has open before it reads the message.
    const visibleVisuals = visual.enabled ? visual.refs.filter(r => r.active) : [];
    const visualSizes = visibleVisuals.flatMap(r => {
      const size = visibleVersion(r).size;
      return size?.w && size?.h ? [size] : [];
    });
    const routed = router.on && !chat.transcript.busy
      ? autoModel(text + visualPayload.context, sent.flatMap(a => (a.text !== undefined ? [a.text] : [])), visualSizes, visibleVisuals.length).catch(() => {})
      : Promise.resolve();
    routed.then(() => live.tell()).then(() => (chat.transcript.busy ? undefined : cast.prepare(text)))
      .then(() => {
        if (cast.minds) return undefined;
        if (pendingId !== null) updatePending(pendingId, { phase: 'sending' });
        return chat.send(text + files + marks + onTask + visualPayload.context, images, later)
          .then(() => {
            if (pendingId !== null) updatePending(pendingId, { phase: 'waiting' });
            return visualPayload.sent.length ? visual.markSent(visualPayload.sent)
              .catch(err => { setVisualNotice(String(err?.message ?? err)); }) : undefined;
          });
      })
      .then(() => onSent?.(text + files))
      .catch((err: any) => {
        if (pendingId !== null) updatePending(pendingId, { phase: 'failed', error: errorText(err?.code ?? String(err)) });
        setDraft(text);
        setAttachments(sent);
      });
  };
  // The Canvas beside the conversation: a code block opened, previewed or run.
  const [canvas, setCanvasItem] = useState<CanvasItem | null>(null);
  const [canvasKey, setCanvasKey] = useState(0);
  const [canvasRatio, setCanvasRatio] = usePlace(`chat.${chatId}.panel.ratio`, 0.42, v => typeof v === 'number' && v >= 0.25 && v <= 0.8);
  const [visualRatio, setVisualRatio] = usePlace(`chat.${chatId}.visual.ratio`, 0.72, v => typeof v === 'number' && v >= 0.58 && v <= 0.84);
  const [panelKind, setPanelKind] = usePlace<WorkspacePanel>(`chat.${chatId}.panel.kind`, 'canvas', v => ['canvas', 'terminal', 'activity', 'changes'].includes(String(v)));
  const [panelDirection, setPanelDirection] = usePlace<WorkspaceDirection>(`chat.${chatId}.panel.direction`, 'horizontal', v => v === 'horizontal' || v === 'vertical');
  const [panelOpen, setPanelOpen] = useState(false);
  // The Canvas fills the chat (its menu's Maximize); the composer stays.
  const [wide, setWide] = useState(false);
  const { ref: chatRoot, narrow } = useContainerNarrow<HTMLElement>(740);
  const setCanvas = (item: CanvasItem | null) => {
    setCanvasItem(item); setCanvasKey(k => k + 1);
    if (item) { setPanelKind('canvas'); setPanelOpen(true); }
  };
  // The live canvas: what the model builds and shows with its `canvas` tool.
  const live = useCanvas(chatId, chat.run, (message, images) => chat.send(message, images));
  // Keep the preview's callbacks fresh without repainting Canvas whenever
  // draft text, token deltas or unrelated chat state changes.
  const liveRef = useRef(live);
  liveRef.current = live;
  const draftSetterRef = useRef(setDraft);
  draftSetterRef.current = setDraft;
  const onCanvasDraft = useCallback((value: string) => draftSetterRef.current(value), []);
  const onCanvasWide = useCallback(() => setWide(value => !value), []);
  const onCanvasNote = useCallback((markdown: string) => setSending({ markdown }), []);
  const choosePanel = (kind: WorkspacePanel) => {
    setPanelKind(kind);
    setPanelOpen(true);
    if (kind === 'canvas') {
      if (!canvas && !live.open && !live.picker) live.toggle().catch(() => {});
    } else if (live.open || live.picker) {
      // Keep the canvas files but don't tell Pi a hidden Canvas is visible.
      live.close();
    }
  };
  const togglePanel = () => {
    if (panelOpen) {
      setPanelOpen(false);
      if (panelKind === 'canvas' && (live.open || live.picker)) live.close();
    } else choosePanel(panelKind);
  };
  // Pi can automatically open a Canvas in the middle of a different panel.
  // Only focus it on a new open event, not on every rerender.
  const liveWasOpen = useRef(false);
  useEffect(() => {
    const now = live.open || live.picker;
    if (now && !liveWasOpen.current) { setPanelKind('canvas'); setPanelOpen(true); }
    liveWasOpen.current = now;
  }, [live.open, live.picker]);
  // Mission Control (the chat grid) reaches this chat by window events: a step
  // to send (vesper:chat-send), and the answer when its turn ends (vesper:chat-turn).
  const tell = useRef((text: string) => {});
  tell.current = text => { live.tell().then(() => chat.send(text, [], 'followUp')).catch(() => {}); };
  useEffect(() => {
    const onSend = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.chatId === chatId && d.text) tell.current(d.text); };
    window.addEventListener('vesper:chat-send', onSend);
    return () => window.removeEventListener('vesper:chat-send', onSend);
  }, [chatId]);
  // The assistant's avatar: the person's images (or the face drawn in code), in the state the chat shows.
  const avatar = useAvatar();
  const [avatarOpen, setAvatarOpen] = useState(false);
  // Dictation: each phrase heard joins the draft; the person reads it before sending.
  const draftNow = useRef(draft);
  draftNow.current = draft;
  const sendAfterDictation = useRef(false);
  const dictation = useDictation(text => {
    const next = draftNow.current ? `${draftNow.current.replace(/\s+$/, '')} ${text}` : text;
    setDraft(next);
    if (sendAfterDictation.current) {
      sendAfterDictation.current = false;
      void submit('steer', next);
    }
  }, currentLang(), { preferRecorded: true });
  useEffect(() => {
    if (dictation.error && pendingRef.current?.source === 'voice' &&
        ['transcribing', 'preparing'].includes(pendingRef.current.phase)) {
      updatePending(pendingRef.current.id, { phase: 'failed', error: dictation.error });
      sendAfterDictation.current = false;
    }
  }, [dictation.error]);
  const voiceModel = dictation.model
    ? voiceModelName(dictation.model)
    : selectedVoiceModelName(dictation.language, dictation.profile);
  // The preflight may load another size than previously selected. Keep the
  // provisional header synchronized with the backend-confirmed model.
  useEffect(() => {
    const pending = pendingRef.current;
    if (pending?.source !== 'voice' || !['preparing', 'transcribing'].includes(pending.phase)) return;
    updatePending(pending.id, {
      model: dictation.model, voiceProfile: dictation.profile, voiceLocale: dictation.language,
    });
  }, [dictation.model, dictation.profile, dictation.language]);
  useEffect(() => {
    const pending = pendingRef.current;
    if (pending?.source === 'voice' && pending.phase === 'preparing' && dictation.phase === 'transcribing') {
      updatePending(pending.id, { phase: 'transcribing', model: dictation.model });
    }
  }, [dictation.phase]);
  const retryVoiceAudio = () => {
    if (!dictation.canRetry) return;
    const pending = pendingRef.current;
    const sendsAfterRetry = pending?.source === 'voice' && pending.phase === 'failed';
    if (sendsAfterRetry) sendAfterDictation.current = true;
    if (dictation.retry()) {
      if (sendsAfterRetry) updatePending(pending.id, {
        phase: 'preparing', error: undefined, model: null,
        voiceProfile: dictation.profile, voiceLocale: dictation.language,
      });
    } else sendAfterDictation.current = false;
  };
  // Right-click the primary controls to change language or translation options.
  const translationControl = (
    <ContextMenu>
      <ContextMenuTrigger>
      <Button iconOnly size="sm" variant="ghost" icon="languages"
        aria-haspopup="menu" aria-disabled={translationBusy || !draft.trim()}
        title={(translationBusy ? t('chat.translation_busy') : t('chat.translation_to', { language: t(translationTarget === 'en' ? 'chat.voice_language_en' : 'chat.voice_language_es') })) + ' · ' + t('chat.context_options')}
        onClick={() => { void translateNow(); }} />
      </ContextMenuTrigger>
        <ContextMenuContent>
          <DropdownMenuLabel>{t('chat.translation_local')}</DropdownMenuLabel>
          <DropdownMenuRadioItem checked={translationTarget === 'en'}
            onClick={() => { setTranslationTarget('en'); localStorage.setItem('vesper:translate:target', 'en'); }}>{t('chat.translation_es_en')}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem checked={translationTarget === 'es'}
            onClick={() => { setTranslationTarget('es'); localStorage.setItem('vesper:translate:target', 'es'); }}>{t('chat.translation_en_es')}</DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          <DropdownMenuRadioItem checked={translateAuto}
            onClick={() => setTranslateAuto(!translateAuto)}>{t('chat.translation_auto')}</DropdownMenuRadioItem>
          {translationOriginal !== null && <DropdownMenuItem onClick={() => {
            setDraft(translationOriginal); setTranslationOriginal(null);
          }}>{t('chat.translation_restore')}</DropdownMenuItem>}
        </ContextMenuContent>
    </ContextMenu>
  );
  const voiceStatusLabel = dictation.phase === 'preparing'
    ? t('chat.voice_preparing_with', { model: voiceModel })
    : dictation.phase === 'transcribing'
      ? t('chat.voice_transcribing_with', { model: voiceModel })
      : dictation.phase === 'listening'
        ? t('chat.voice_listening_with', { model: voiceModel })
        : t('chat.voice_start');
  const voice = (
    <ContextMenu>
      <ContextMenuTrigger>
      <Toggle className="vesper-dictation" aria-haspopup="menu" pressed={dictation.listening} disabled={!dictation.supported}
        onPressedChange={() => { void dictation.toggle(); }}
        title={(!dictation.supported ? t('chat.voice_error_unsupported') : dictation.error || voiceStatusLabel) + ' · ' + t('chat.context_options')}
        aria-label={(!dictation.supported ? t('chat.voice_error_unsupported') : voiceStatusLabel) + ' · ' + dictation.language}>
        {dictation.preparing ? <Spinner size={16} /> : <Icon name="mic" size={16} />}
      </Toggle>
      </ContextMenuTrigger>
        <ContextMenuContent>
          <DropdownMenuLabel>{t('chat.voice_language_select')}</DropdownMenuLabel>
          <DropdownMenuRadioItem checked={dictation.language === 'es-ES'}
            onClick={() => dictation.selectLanguage('es-ES')}>{t('chat.voice_language_es')}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem checked={dictation.language === 'en-US'}
            onClick={() => dictation.selectLanguage('en-US')}>{t('chat.voice_language_en')}</DropdownMenuRadioItem>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('chat.voice_model_select')}</DropdownMenuLabel>
          <DropdownMenuRadioItem checked={dictation.profile === 'accurate'}
            onClick={() => dictation.selectProfile('accurate')}>
            {t('chat.voice_model_accurate', { model: dictation.language === 'es-ES' ? 'Small' : 'Medium' })}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem checked={dictation.profile === 'fast'}
            onClick={() => dictation.selectProfile('fast')}>{t('chat.voice_model_fast')}</DropdownMenuRadioItem>
          {dictation.canRetry && <>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon="refresh" onClick={retryVoiceAudio}>{t('chat.pending.retry_audio')}</DropdownMenuItem>
          </>}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{t('chat.voice_local_hint')}</DropdownMenuLabel>
          {dictation.model && <DropdownMenuLabel>{t('chat.voice_active_model', { model: voiceModel })}</DropdownMenuLabel>}
        </ContextMenuContent>
    </ContextMenu>
  );
  const voiceOverlay = dictation.phase !== 'idle' && (
    <VoiceRecorder phase={dictation.phase} wave={dictation.wave}
      onStop={dictation.stop} onCancel={() => {
        sendAfterDictation.current = false;
        if (pendingRef.current?.source === 'voice' &&
            ['transcribing', 'preparing'].includes(pendingRef.current.phase)) clearPending();
        dictation.cancel();
      }}
      onSend={() => {
        sendAfterDictation.current = true;
        const pendingId = beginPending('', 'transcribing', 'voice');
        updatePending(pendingId, {
          model: dictation.model, voiceProfile: dictation.profile, voiceLocale: dictation.language,
        });
        dictation.stop();
      }} sendLabel={t('chat.send')}
      preparingLabel={t('chat.voice_preparing_with', { model: voiceModel })}
      listeningLabel={t('chat.voice_listening_with', { model: voiceModel })}
      transcribingLabel={t('chat.voice_transcribing_with', { model: voiceModel })}
      doneLabel={t('chat.voice_done')} stopLabel={t('chat.voice_stop_transcribe')}
      cancelLabel={t('chat.voice_cancel')} />
  );
  const avatarState = dictation.listening ? 'listening' : stateOf(chat.transcript, !!draft.trim());
  // The face follows the feeling of the last reply (its words), as a character's sprite does.
  const lastReply = useMemo(() => textOf([...chat.transcript.messages].reverse().find(m => m.role === 'assistant')), [chat.transcript.messages]);
  const mood = useMemo(() => moodOf(emotionOf(lastReply)), [lastReply]);
  const presence = <Presence state={avatarState} mood={mood} src={avatarUrl(imageFor(avatar.config?.images ?? {}, avatarState, mood))} size={30}
    label={`${avatar.config?.name || t('chat.avatar.default_name')} · ${t(`chat.avatar.state_${avatarState}`)}`} onClick={() => setAvatarOpen(true)} />;
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !chat.transcript.busy) {
      const last = [...chat.transcript.messages].reverse().find(m => m.role === 'assistant');
      window.dispatchEvent(new CustomEvent('vesper:chat-turn', { detail: { chatId, text: last ? messageText(last.content as any) : '' } }));
    }
    wasBusy.current = chat.transcript.busy;
  }, [chat.transcript.busy]);
  // Text selected in a message: an instruction goes out at once (after any turn
  // running); Ask puts it in the composer for the person's own question.
  const onSelect = (action: SelectAction, text: string, code: boolean) => {
    const quote = quoteOf(text, code);
    if (action === 'copy') return void navigator.clipboard?.writeText(text).catch(() => {});
    if (action === 'note') return setSending({ markdown: code ? quote : text });
    // Into Focus's next (a productivity task): the first line its title, the whole selection its description.
    if (action === 'task') {
      const title = text.trim().split('\n')[0].slice(0, 300);
      return void api('/productivity/tasks', { title, description: text.trim() }).then(() => setNotice({ key: 'chat.task_made', params: { title } }), () => {});
    }
    if (action === 'elsewhere') return onSearchSessions?.(searchSeed(text));
    if (action === 'ask') {
      setDraft(`${quote}\n\n${draftNow.current}`);
      return void setTimeout(() => focusComposer());
    }
    if (SENDS.has(action)) live.tell().then(() => chat.send(`${quote}\n\n${t(`chat.select.ask_${action}`)}`, [], 'followUp')).catch(() => {});
  };
  // The bar says what each button does (Aurora's): to a note, canvas, run, copy.
  const codeBlock: CodeRenderer = (lang, text) => visualUIBlocks(lang, text) ?? mermaidBlocks(lang, text) ?? (
    <CodeView lang={lang} text={text} copyLabel={t('chat.code_copy')} copiedLabel={t('chat.code_copied')} actions={<>
      <CodeViewAction icon="note" label={t('chat.code_note')} onClick={() => setSending({ markdown: '```' + lang + '\n' + text + '\n```' })} />
      <CodeViewAction icon="layers" label={t('chat.code_canvas')} title={t('canvas.open')} onClick={() => setCanvas({ lang, text })} />
      {runnable(lang) && <CodeViewAction icon="play" label={t('chat.code_run')} title={t('canvas.run')} onClick={() => setCanvas({ lang, text, run: true })} />}
    </>} />
  );
  const complete = (command: SlashCommand) => { setDraft(`/${command.command} `); setPicked(0); };
  const takeBack = () => chat.takeQueue().then(q => {
    const texts = [...q.steering, ...q.followUp];
    if (texts.length) setDraft([...texts, draft].filter(Boolean).join('\n\n'));
    // Their images come back as attachments.
    const images = [...q.images.steering, ...q.images.followUp].flat() as Attachment['image'][];
    if (images.length) setAttachments(list => [...list, ...images.map((image, i) => ({ name: `image-${i + 1}`, image }))]);
  }, () => {});
  // Abort Pi first: waiting for clear_queue can otherwise block Stop while Pi is busy.
  // Once the turn is cancelled, return queued prompts to the composer.
  // Stopping can take a while (a long prompt being read cannot be cut mid-way): it shows, and says so when it is slow.
  const [stopping, setStopping] = useState(false);
  const [forceStopAvailable, setForceStopAvailable] = useState(false);
  const [forceStopping, setForceStopping] = useState(false);
  const forcedRef = useRef(false);
  useEffect(() => {
    if (chat.transcript.busy) return;
    setStopping(false);
    setForceStopAvailable(false);
    setForceStopping(false);
  }, [chat.transcript.busy]);
  useEffect(() => {
    if (!stopping) { setForceStopAvailable(false); return; }
    const slow = setTimeout(() => {
      setForceStopAvailable(true);
      setNotice({ key: 'chat.stop_slow' });
    }, 4000);
    return () => clearTimeout(slow);
  }, [stopping]);
  const stop = () => {
    if (stopping) return;
    forcedRef.current = false;
    setStopping(true);
    chat.abort()
      .then(() => forcedRef.current ? undefined : takeBack())
      .then(() => forcedRef.current ? undefined : sayIfStillReading())
      .catch((err: any) => {
        if (forcedRef.current) return;
        setStopping(false);
        setNotice({ key: 'chat.stop_failed', params: { error: errorText(err?.code ?? String(err)) } });
      });
  };
  const forceStop = () => {
    if (!stopping || !forceStopAvailable || forceStopping) return;
    forcedRef.current = true;
    setForceStopping(true);
    // The ordinary Pi abort may not interrupt a provider or a hanging tool.
    // Stop only this chat's Pi process; its session reloads on the next request.
    chat.run({ type: 'kill' }).catch((err: any) => {
      forcedRef.current = false;
      setStopping(false);
      setForceStopping(false);
      setNotice({ key: 'chat.stop_failed', params: { error: errorText(err?.code ?? String(err)) } });
    });
  };
  // Pi and the app are free at once, but llama.cpp cannot be interrupted while it reads a prompt: a new message waits behind it.
  const sayIfStillReading = () => new Promise<void>(done => setTimeout(() => {
    chat.run({ type: 'provider' }).then((next: any) => {
      const wait = slotWait(next?.slot);
      if (wait?.kind === 'reading') setNotice({ key: 'chat.stop_reading', params: { pct: wait.pct } });
    }).catch(() => {}).finally(done);
  }, 800));
  const onChatKey = (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 't') { e.preventDefault(); remember('thinking', !expand.thinking); setRedraw(n => n + 1); }
    else if (e.key === 'o') { e.preventDefault(); remember('tools', !expand.tools); setRedraw(n => n + 1); }
    else if (e.key === 'g') { e.preventDefault(); setBigEditor(open => !open); }
  };

  const vn = cast.active ? cast.vn : null;
  const shownTranscript = vn?.style === 'classic' ? { ...chat.transcript, messages: lastSaid(chat.transcript.messages as any) as typeof chat.transcript.messages } : chat.transcript;
  const transcriptView = !chat.historyReady && !chat.transcript.messages.length && !pendingSend ? (
    <Stack gap={2} grow align="center" justify="center" className="vesper-chat-transcript" role="status">
      {chat.error ? <Icon name="warning" size={18} /> : <Spinner size={18} />}
      <TypographyMuted>{t(chat.error ? 'chat.history_unavailable' : 'chat.history_loading')}</TypographyMuted>
      {chat.error && <Button size="sm" variant="outline" icon="refresh" onClick={() => { void chat.retryHistory().catch(() => {}); }}>
        {t('chat.history_retry')}
      </Button>}
    </Stack>
  ) : (
    <StableTranscriptView transcript={shownTranscript} chatId={chatId} checkpointVersion={checkpoints.all} pending={pendingSend}
      contextTokens={transcriptUsage.context}
      contextWindow={chat.piState?.model?.contextWindow} promptSlot={promptSlot}
      assistantName={chat.piState?.model?.name ?? chat.piState?.model?.id ?? 'Pi'}
      canRetryVoice={dictation.canRetry}
      onRetryPending={() => {
        if (pendingSend?.phase !== 'failed') return;
        if (pendingSend.source === 'voice') { retryVoiceAudio(); return; }
        void submit('steer', pendingSend.text);
      }}
      models={models} code={codeBlock} onSendToNote={setSending}
      onEdit={entryId => backTo(entryId, 'edit')}
      onFork={entryId => backTo(entryId, 'fork')}
      onRestore={entryId => setGoingBack({ entryId })} hasCheckpoint={entryId => checkpoints.byMessage.has(entryId)}
      previewRestore={entryId => checkpoints.diff(checkpoints.byMessage.get(entryId)!.id).then(d => readableDiff(d).split('\n').slice(0, 8).join('\n'))}
      onRevertTool={id => setReverting(id)} revertable={id => checkpoints.byTool.has(id)}
      ghosts={ghosts} onFixTests={text => chat.send(text).catch(() => {})}
      onRegenerate={entryId => { act({ type: 'message-regenerate', targetId: entryId, ...(castSpeaker && { speaker: castSpeaker }) }).catch(() => {}); }}
      tools={(message, last, speaker) => <MessageTools message={message} last={last} busy={chat.transcript.busy} speaker={speaker ?? castSpeaker} provider={chat.piState?.model?.provider} act={act} onRewrite={entryId => backTo(entryId, 'edit')} describe={describeInMessage} />}
      picture={message => <PictureLine message={message} pics={pics} busy={chat.transcript.busy} />} onDrawImage={src => setDrawing({ src })} expand={{ ...expand, redraw }} onRemember={remember} onSelect={onSelect}
      onEndThinking={chat.endThinking && (() => chat.endThinking!().catch(() => {}))}
      cast={castView(cast)} intro={cast.active && cast.empty ? <GreetingCard cast={cast} onError={text => setNotice({ key: 'chars.failed', params: { error: text } })} /> : undefined} />
  );
  const transcript = vn && vn.style !== 'off' ? (
    <Stack gap={0} h="fill" className={['vesper-vn', `is-${vn.style}`, vn.letterbox && 'is-letterbox'].filter(Boolean).join(' ')}>
      <VnStage cast={cast} />
      {transcriptView}
    </Stack>
  ) : transcriptView;

  const closePanelRef = useRef(togglePanel);
  closePanelRef.current = togglePanel;
  const onCanvasClose = useCallback(() => closePanelRef.current(), []);
  // One dock, multiple real views. The Canvas remains the existing component.
  const side = () => <ChatWorkspacePanels kind={panelKind} direction={panelDirection}
    compactCanvas={panelKind === 'canvas' && live.open && !!live.canvas && !canvas && !live.picker}
    onSelect={choosePanel} onDirection={setPanelDirection} onClose={togglePanel}
    transcript={chat.transcript} checkpoints={checkpoints} chatId={chatId}
    canvas={canvas
      ? <Canvas key={canvasKey} item={canvas} chatId={chatId} onClose={() => { setCanvas(null); setPanelOpen(false); }} />
      : <StableLiveCanvas live={live} liveRef={liveRef} wide={wide} onWide={onCanvasWide} onClose={onCanvasClose} onSendToNote={onCanvasNote}
          composerDocked onComposerContext={setCanvasContext} onComposerDraft={onCanvasDraft} />}
  />;

  // Rich editor remains mounted as the primary composer row grows.
  const composerEditor = (
        <Textarea
            hidden={preview}
            maxRows={8}
            variant="inline"
            className={draft.startsWith('!') ? 'is-terminal' : ''}
            value={draft}
            placeholder={t('chat.placeholder')}
            removeLabel={t('chat.unattach')}
            dropHint={t('chat.drop_inline')}
            wrapperClassName="vesper-chat-composer-textarea"
            onFiles={(files: File[], ids: string[]) => attach(files, ids)}
            onOrder={setInlineOrder}
            onRemoveFile={(id: string) => setAttachments(list => list.filter(a => a.id !== id))}
            onOpenFile={(id: string) => { const at = attachedRef.current.findIndex(a => a.id === id); if (at >= 0) setViewing(at); }}
            onPaste={(e: ClipboardEvent) => {
              const text = e.clipboardData?.getData('text/plain') || '';
              if (/file:\/\//.test(text)) { e.preventDefault(); setDraft(draft.replace(/file:\/\/[^\s]+/g, '').trim()); }
            }}
            onInput={(e: any) => { setRecall(-1); let v = e.currentTarget.value; if (v.includes('file://')) v = v.replace(/file:\/\/[^\s]+/g, '').trim(); setDraft(v); }}
            onKeyDown={(e: KeyboardEvent) => {
              if (suggestions.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                setPicked(p => (p + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length);
              } else if (suggestions.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && draft !== `/${suggestions[picked]?.command}`))) {
                e.preventDefault();
                complete(suggestions[Math.min(picked, suggestions.length - 1)]);
              } else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(e.altKey ? 'followUp' : 'steer'); }
              else if (e.key === 'Escape' && chat.transcript.busy) {
                e.preventDefault();
                if (forceStopAvailable) forceStop();
                else stop();
              }
              else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !suggestions.length && (!draft || recall >= 0)) {
                const next = recall + (e.key === 'ArrowUp' ? 1 : -1);
                if (next >= sentTexts.length || (next < 0 && recall < 0)) return;
                e.preventDefault();
                setRecall(next);
                setDraft(next < 0 ? '' : sentTexts[next]);
              }
            }}
            attachments={attachments.length > 0 ? (
              <>
                {attachments.map((a, i) => (linked(a) ? (
                  a.image && <span key={i} class="vesper-chat-inline-image-actions">
                    <Button iconOnly size="sm" variant="ghost" icon="brush" className="vesper-chat-attachment-draw" title={`${t('chat.image_draw')} · ${a.name}`}
                      onClick={() => setDrawing({ src: dataUrlOf(a.image!), index: i, pages: a.drawing })} />
                    {visual.enabled && <Button iconOnly size="sm" variant="ghost" icon="bookmark"
                      title={t('chat.visual.pin')} onClick={() => { void pinAttachmentAsVisual(a); }} />}
                  </span>
                ) : (
                  <span key={i} class="vesper-textarea-attachment">
                    {a.image? <ImageAttachment src={`data:${a.image.mimeType};base64,${a.image.data}`} name={a.name} w={a.size?.w} h={a.size?.h} onRemove={() => setAttachments(list => list.filter((_, j) => j !== i))} onEdit={() => setViewing(i)} /> : <Icon name="file-text" size={14} />}
                    <span class="vesper-textarea-attachment-name">{a.name}</span>
                    {a.size?.w ? <span class="vesper-textarea-attachment-cost" title={t('chat.image_tokens_title', { w: a.size.w, h: a.size.h })}>≈{short(visionTokens(a.size.w, a.size.h))}</span> : null}
                    {a.image && <Button iconOnly size="sm" variant="ghost" icon="brush" className="vesper-chat-attachment-draw" title={t('chat.image_draw')}
                      onClick={() => setDrawing({ src: dataUrlOf(a.image!), index: i, pages: a.drawing })} />}
                    {a.image && visual.enabled && <Button iconOnly size="sm" variant="ghost" icon="bookmark"
                      title={t('chat.visual.pin')} onClick={() => { void pinAttachmentAsVisual(a); }} />}
                    <Button iconOnly size="sm" variant="ghost" icon="close" title={t('chat.unattach')} onClick={() => setAttachments(list => list.filter((_, j) => j !== i))} />
                  </span>
                )))}
                {attachments.filter(a => a.image).length > 1 && <Button iconOnly size="sm" variant="ghost" icon="layers" title={t('chat.image_combine', combineCost())} onClick={() => combine().catch(() => {})} />}
                {attachments.length > 1 && <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chat.unattach_all')} onClick={() => setAttachments([])} />}
              </>
            ) : undefined}
          />
  );

  // A visual workspace lives beside the conversation on desktop. Only the
  // small-screen/other-dock fallback opens it from the composer.
  const visualPanel = visual.enabled && <VisualReferencesPanel
    refs={visual.refs} error={visual.error || visualNotice} canReload={!!visual.error} localMode={visual.localMode}
    ready={visual.ready} resend={visual.resend} onResend={visual.setResendImages}
    onReload={() => { void visual.reload().catch(err => setVisualNotice(String(err))); }}
    onAdd={files => { void addVisualFiles(files); }} onBlank={() => { void createVisualCanvas(); }}
    onReplace={(id, file) => { void replaceVisual(id, file); }} onEdit={editVisual}
    onRestore={(id, version) => { visual.restore(id, version).catch(err => setVisualNotice(String(err))); }}
    onToggle={id => { visual.toggle(id).catch(err => setVisualNotice(String(err))); }}
    onToggleAnnotations={id => { visual.toggleAnnotations(id).catch(err => setVisualNotice(String(err))); }}
    onRemove={id => { if (window.confirm(t('chat.visual.confirm_remove')))
      visual.remove(id).catch(err => setVisualNotice(String(err))); }}
    onRename={(id, name) => { visual.rename(id, name).catch(err => setVisualNotice(String(err))); }} />;
  // Dock the composer below the chat transcript, freeing the whole canvas height.
  const dockComposer = panelOpen && !(panelKind === 'canvas' && wide && live.open && live.canvas && !canvas && !live.picker);
  const canvasComposerActive = Boolean(panelOpen && panelKind === 'canvas' && live.open && live.canvas && !canvas && !live.picker && canvasContext);
  const visualInline = visual.enabled && (narrow || panelOpen);
  const composer = (
      <Stack as="form" elRef={form} data-surface="composer" className="vesper-chat-composer" onSubmit={e => { e.preventDefault(); submit(); }}
        onDragOver={(e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); }}
        onDrop={(e: DragEvent) => { if (e.dataTransfer?.files.length) { e.preventDefault(); attach(e.dataTransfer.files); } }}>
        <QuestionCard chat={chat} asker={cast.active ? { name: (cast.members.find(m => m.id === cast.current.id) ?? cast.character)?.name ?? '' } : undefined} />
        {visualInline && <Row className="vesper-chat-visual-compact" gap={2} align="center">
          <Popover>
            <PopoverTrigger>
              <Button size="sm" variant="outline" icon="image">
                {t('chat.visual.title')} · {visual.refs.filter(r => !r.removed).length}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="vesper-chat-visual-popover">
              {visualPanel}
            </PopoverContent>
          </Popover>
          {visual.error && <TypographyMuted>{visual.error}</TypographyMuted>}
        </Row>}
        <QueueList queue={chat.transcript.queue} onCancel={(kind, i) => chat.unqueue(kind, i).catch(() => {})} onTakeBack={takeBack} />
        {preview && <Markdown text={draft || ' '} code={codeBlock} className="vesper-chat-preview" />}
        {draft.startsWith('!') && !preview && (
          <Row gap={1}>
            <Badge variant="outline">$ {t('chat.bash_hint')}</Badge>
            {draft.startsWith('!!') && <Badge variant="outline" title={t('chat.bash_outside_title')}>{t('chat.bash_outside')}</Badge>}
          </Row>
        )}
        {(() => {
          // A visual loop's rounds in the last turn: how close each look came to the goal.
          const rounds = visualRounds;
          if (!rounds.length) return null;
          const last = rounds[rounds.length - 1];
          return (
            <Row gap={2} class={`vesper-loop${last.match >= 90 ? ' is-done' : ''}`} title={rounds.map(r => `${r.round}: ${r.match}/100`).join(' · ')}>
              <Icon name="repeat" size={13} />
              <span>{t('chat.loop_label', { round: last.round, match: last.match })}</span>
              <Row as="span" gap={0} align="end" className="vesper-loop-bars">{rounds.map(r => <span key={r.round} style={{ height: `${Math.max(8, r.match)}%` }} />)}</Row>
            </Row>
          );
        })()}
        {(() => {
          // The context tank, while something is being written or attached.
          const window = chat.piState?.model?.contextWindow;
          if (!window || (!draft.trim() && !attachments.length)) return null;
          const fill = tank({ context: transcriptUsage.context, window, text: draft, files: attachments.flatMap(a => (a.text ? [a.text] : [])), images: attachments.flatMap(a => (a.size?.w ? [a.size] : [])) });
          return fill.level === 'ok' && fill.full !== null && fill.full < 0.5 ? null : (
            <ContextTank tank={fill} window={window} onCombine={() => combine().catch(() => {})} onDropFiles={() => setAttachments(list => list.filter(a => !a.text))}
              onCompact={() => chat.run({ type: 'compact' }).catch(() => {})} />
          );
        })()}
                
        {viewing !== null && attachments[viewing]?.image && (
          <Lightbox src={`data:${attachments[viewing].image!.mimeType};base64,${attachments[viewing].image!.data}`} alt={attachments[viewing].name}
            onClose={() => setViewing(null)}
            // The brush is the chat's drawing board (UI Studio's), on the picture as the viewer shows it.
            onPaint={(src, edited) => { const at = viewing; setViewing(null); setDrawing({ src, index: at, pages: edited ? undefined : attachments[at].drawing }); }}
            onSave={url => {
              const [head, data] = url.split(',');
              const mimeType = /data:([^;]+)/.exec(head)![1];
              const at = viewing;
              // Turned or mirrored: the old board and its marks no longer match the picture.
              sizeOf(url).then(size => setAttachments(list => list.map((a, j) => (j === at ? { ...a, image: { type: 'image', data, mimeType }, size, drawing: undefined, notes: undefined, about: undefined } : a))));
              setViewing(null);
            }} />
        )}
        {drawing && (
          <ImageEditor src={drawing.src} pages={drawing.pages} onClose={() => setDrawing(null)} onSave={async ({ image, pages, notes, size }) => {
            if (drawing.referenceId) {
              const { referenceId, purpose, referenceVersion } = drawing;
              try {
                const changed = await visual.saveEdit(referenceId, { image, pages, notes, size }, purpose ?? 'edit', referenceVersion);
                setVisualNotice(t(changed ? 'chat.visual.saved' : 'chat.visual.unchanged'));
              } catch (err: any) {
                if (String(err?.message ?? err) === 'visual.stale_edit') throw Error(t('chat.visual.stale_edit'));
                throw err; // ImageEditor keeps the editable board open and shows the error.
              }
            } else {
              const at = drawing.index;
              const drawn = { image, drawing: pages, notes, size };
              setAttachments(list => (at === undefined ? [...list, { name: 'drawing.png', ...drawn }] : list.map((a, j) => (j === at ? { ...a, ...drawn } : a))));
            }
            setDrawing(null);
          }} />
        )}
        <input ref={fileInput} type="file" multiple hidden onChange={(e: any) => { attach(e.currentTarget.files); e.currentTarget.value = ''; }} />
        <ComposerBar editor={composerEditor} recordingOverlay={voiceOverlay || undefined} chatId={chatId} chat={chat} onPromptSlot={setPromptSlot} models={models} onPickModel={pickModel} router={router} onRouter={onRouter} onAttach={() => fileInput.current?.click()} onSlash={slash}
          chatMode={chatMode} onChatMode={onChatMode} workspace={workspace} onWorkspace={onWorkspace} onNewChatIn={onNewChatIn}
          hasMessage={!!draft.trim() || attachments.length > 0 || (visual.enabled && visual.refs.some(visualPending))}
          canSend={(!visual.enabled || (visual.ready && !visual.error)) && (!!draft.trim() || attachments.length > 0 || (visual.enabled && visual.refs.some(visualPending)))}
          onStop={stop} onForceStop={forceStop} stopping={stopping} forceStopAvailable={forceStopAvailable} forceStopping={forceStopping} onFollowUp={() => submit('followUp')} preview={preview} onPreview={() => setPreview(p => !p)} onBigEditor={() => setBigEditor(true)}
          canvas={panelOpen} onCanvas={togglePanel} panelKind={panelKind} onPanelChoice={choosePanel}
          nearSend={<>{translationControl}{voice}</>} avatar={presence}
          canvasTools={canvasComposerActive && canvasContext && <>
            <span class="vesper-chat-canvas-anchor" title={canvasContext.path}>
              <Icon name="crosshair" size={13} />{canvasContext.path.split('/').pop()}{canvasContext.lines ? `:${canvasContext.lines.from}${canvasContext.lines.to !== canvasContext.lines.from ? `–${canvasContext.lines.to}` : ''}` : ''}
            </span>
            <ToggleGroup className="is-compact" value={canvasEditMode} onValueChange={(v: 'edit' | 'suggest' | 'variants' | null) => v && setCanvasEditMode(v)}>
              <ToggleGroupItem value="edit" icon="edit" title={t('canvas.mode.edit_title')} />
              <ToggleGroupItem value="suggest" icon="bulb" title={t('canvas.mode.suggest_title')} />
              <ToggleGroupItem value="variants" icon="copy" title={t('canvas.mode.variants_title')} />
            </ToggleGroup>
            <Button iconOnly size="sm" variant={canvasThink ? 'secondary' : 'ghost'} icon="brain" active={canvasThink} title={t(canvasThink ? 'canvas.think_on' : 'canvas.think_off')} onClick={() => setCanvasThink(v => !v)} />
            <Button iconOnly size="sm" variant={canvasLocked ? 'secondary' : 'ghost'} icon={canvasLocked ? 'lock' : 'unlock'} disabled={!canvasContext.lines} title={t(canvasLocked ? 'canvas.locked' : 'canvas.unlocked')} onClick={() => setCanvasLocked(v => !v)} />
            <Popover>
              <PopoverTrigger><Button iconOnly size="sm" variant="ghost" icon="wand" title={t('canvas.my_prompts')} /></PopoverTrigger>
              <PopoverContent align="end"><Stack gap={1}>
                {QUICK[canvasContext.kind].map(id => <Button key={id} size="sm" variant="ghost" onClick={() => setDraft(t(`canvas.quick.${id}_ask`))}>{t(`canvas.quick.${id}`)}</Button>)}
              </Stack></PopoverContent>
            </Popover>
            <Button iconOnly size="sm" variant="ghost" icon="split" title={t(panelDirection === 'horizontal' ? 'chat.dock.below' : 'chat.dock.right')} onClick={() => setPanelDirection(d => d === 'horizontal' ? 'vertical' : 'horizontal')} />
            <Button iconOnly size="sm" variant="ghost" icon="selectComponent" title={t('canvas.pick_title')} onClick={canvasContext.select} />
            <Button iconOnly size="sm" variant="ghost" icon="brush" title={t('canvas.draw_title')} onClick={canvasContext.draw} />
            {canvasContext.lines && <Button iconOnly size="sm" variant="ghost" icon="close" title={t('canvas.clear_anchor')} onClick={canvasContext.clearSelection} />}
          </>}
          extra={<><Button iconOnly size="sm" variant={visual.enabled ? 'primary' : 'ghost'} icon="image"
            title={t('chat.visual.title')} aria-label={t('chat.visual.title')} active={visual.enabled}
            onClick={() => visual.setMode(!visual.enabled)} /><QuickAnswer chat={chat} /><PicturesMenu pics={pics} cast={cast} draft={draft} /><InsertMenu chatId={chatId} draft={draft} characters={cast.active && !cast.minds ? (cast.character ? [cast.character] : cast.members) : []} busy={chat.transcript.busy} act={act} onUsed={() => setDraft('')} onImpersonate={impersonate} /></>} />
        {avatarOpen && <AvatarDialog onClose={() => setAvatarOpen(false)} />}
      </Stack>
  );

  return (
    <Stack as="section" gap={0} h="fill" className="vesper-chat" elRef={chatRoot} onKeyDown={onChatKey}>
      <Row as="header" gap={1} scroll align="center" className="vesper-chat-toolbar" aria-label={t("chat.tools")}>
        <div className="vesper-chat-toolbar-group" role="group" aria-label={t("chat.tools.configuration")}>
        <Button iconOnly size="sm" variant="ghost" icon="settings"
          title={t('providers.title')} aria-label={t('providers.title')}
          onClick={() => setProvidersOpen(true)} />
        <Button iconOnly size="sm" variant="ghost" icon="info"
          title={t('chat.panel.system')} aria-label={t('chat.panel.system')}
          onClick={() => setPanel('system')} />
        </div>
        <div className="vesper-chat-toolbar-group" role="group" aria-label={t("chat.tools.workflows")}>
        {isDuelFolder(workspace)
          ? <Button iconOnly size="sm" variant="ghost" icon="split"
              title={t('chat.duel_compare')} aria-label={t('chat.duel_compare')}
              onClick={() => setDuel('compare')} />
          : onOpenChats && models.length > 0 && <>
              <Button iconOnly size="sm" variant="ghost" icon="layers"
                title={t('chat.sandbox_open')} aria-label={t('chat.sandbox_open')}
                onClick={() => setDuel('sandbox')} />
              {models.length > 1 && <Button iconOnly size="sm" variant="ghost" icon="split"
                title={t('chat.duel_open')} aria-label={t('chat.duel_open')}
                onClick={() => setDuel('start')} />}
            </>}
        {checkpoints.all.length > 0 && <Button iconOnly size="sm" variant="ghost" icon="history"
          title={t('chat.time_open')} aria-label={t('chat.time_open')}
          onClick={() => setTimeOpen(true)} />}
        </div>
        <div className="vesper-chat-toolbar-group" role="group" aria-label={t("chat.tools.utilities")}>
        <Button iconOnly size="sm" variant="ghost" icon="play"
          title={t('chat.film_title')} aria-label={t('chat.film_title')}
          disabled={!chat.transcript.messages.length}
          onClick={() => { recordFilm().catch(() => {}); }} />
        <Button iconOnly size="sm" variant={cast.active ? 'secondary' : 'ghost'} icon="user"
          title={t(cast.active ? 'chars.chat_settings' : 'chars.play_with')}
          aria-label={t(cast.active ? 'chars.chat_settings' : 'chars.play_with')}
          onClick={() => setCastOpen(true)} />
        <Button iconOnly size="sm" variant="ghost" icon="download"
          title={t('chat.export_pdf')} aria-label={t('chat.export_pdf')}
          onClick={() => printTranscript(form.current?.closest('.vesper-chat')?.querySelector('.vesper-chat-transcript'), document.title)} />
        </div>
      </Row>
      <CastBar cast={cast} busy={chat.transcript.busy} onSettings={() => setCastOpen(true)} onError={text => setNotice({ key: 'chars.failed', params: { error: text } })} topic={draft} onTopicUsed={() => setDraft('')} />
      {castOpen && <CastSheet cast={cast} chatId={chatId} onClose={() => setCastOpen(false)} onError={text => setNotice({ key: 'chars.failed', params: { error: text } })} />}

      {panelOpen && panelKind === 'canvas' && wide && live.open && live.canvas && !canvas && !live.picker
        ? <Stack gap={0} grow minH={0} minW={0} className="vesper-chat-wide">{side()}</Stack>
        : panelOpen ? (
          <ResizablePanelGroup direction={narrow ? 'vertical' : panelDirection} ratio={canvasRatio} onRatioChange={setCanvasRatio} min={0.25} max={0.8} className="vesper-chat-split">
            <ResizablePanel>
              <Stack gap={0} grow minW={0} minH={0} className="vesper-chat-conversation">
                {transcript}
                {composer}
              </Stack>
            </ResizablePanel>
            <ResizableHandle direction={narrow ? 'vertical' : panelDirection} label={t('chat.dock.resize')} />
            <ResizablePanel slot="last">{side()}</ResizablePanel>
          </ResizablePanelGroup>
        ) : visual.enabled && !narrow ? (
          <ResizablePanelGroup direction="horizontal" ratio={visualRatio} onRatioChange={setVisualRatio}
            min={0.58} max={0.84} className="vesper-chat-visual-split">
            <ResizablePanel>
              <Stack gap={0} grow minW={0} minH={0} className="vesper-chat-conversation">
                {transcript}
                {composer}
              </Stack>
            </ResizablePanel>
            <ResizableHandle direction="horizontal" label={t('chat.visual.resize')} />
            <ResizablePanel slot="last">
              <Stack gap={0} grow minW={0} minH={0} className="vesper-chat-visual-sidebar">{visualPanel}</Stack>
            </ResizablePanel>
          </ResizablePanelGroup>
        ) : transcript}
      {chat.error && <Alert tone="err" icon="warning" className="vesper-chat-alert" onDismiss={chat.clearError}>{errorText(chat.error)}</Alert>}

      {review && (
        <ReviewCard review={review} auto={autoReview} onClose={() => setReview(null)}
          onAuto={on => { setAutoReview(on); try { localStorage.setItem('vesper.chat.review', on ? 'on' : 'off'); } catch { /* this visit only */ } }}
          onSend={text => { setReview(null); chat.send(`${t('chat.review_prompt')}\n\n${text}`).catch(() => {}); }} />
      )}
      {restored && (
        <Alert tone="ok" icon="history" className="vesper-chat-alert" onDismiss={() => setRestored(null)}>
          {t('chat.restored', { count: restored.count })}{' '}
          <Button size="sm" variant="ghost" icon="undo" onClick={() => checkpoints.restore(restored.undo, restored.paths).then(() => setRestored(null), () => {})}>{t('chat.restore_undo')}</Button>
        </Alert>
      )}
      {goingBack && checkpoints.byMessage.get(goingBack.entryId) && (() => {
        const { entryId, then } = goingBack;
        const checkpoint = checkpoints.byMessage.get(entryId)!;
        const conversation = () => {
          setGoingBack(null);
          if (then) (then === 'edit' ? chat.edit(entryId) : chat.fork(entryId)).catch(() => {});
        };
        return (
          <RestoreDialog back={!!then} load={() => checkpoints.changes(checkpoint.id)} loadDiff={() => checkpoints.diff(checkpoint.id)} onClose={() => setGoingBack(null)} onChatOnly={conversation}
            onFiles={() => checkpoints.restore(checkpoint.id).then(r => { setRestored({ count: r.changed.length, undo: r.undo, paths: [] }); conversation(); })}
            onHunks={hunks => checkpoints.restoreHunks(checkpoint.id, hunks).then(r => { setRestored({ count: r.changed.length, undo: r.undo, paths: Object.keys(hunks) }); conversation(); })} />
        );
      })()}
      {(duel === 'start' || duel === 'sandbox') && (
        <DuelStart chatId={chatId} models={models} current={chat.piState?.model} draft={draft} sandbox={duel === 'sandbox'} onClose={() => setDuel(null)}
          onStarted={ids => { setDuel(null); onOpenChats?.(ids); }} />
      )}
      {duel === 'compare' && <DuelCompare chatId={chatId} onClose={() => setDuel(null)} onDone={origin => { setDuel(null); onOpenChats?.([origin]); }} />}
      {timeOpen && (
        <TimeMachine checkpoints={checkpoints.all} diff={id => checkpoints.diff(id)} onClose={() => setTimeOpen(false)}
          messageOf={id => [...checkpoints.byMessage].find(([, c]) => c.id === id)?.[0]}
          onRestore={c => checkpoints.restore(c.id).then(r => setRestored({ count: r.changed.length, undo: r.undo, paths: [] }))}
          onBranch={(entryId, c) => checkpoints.restore(c.id).then(r => { setRestored({ count: r.changed.length, undo: r.undo, paths: [] }); return chat.fork(entryId); })} />
      )}
      {reverting && checkpoints.byTool.get(reverting) && (() => {
        const { checkpoint, path } = checkpoints.byTool.get(reverting)!;
        return (
          <RestoreDialog back={false} title={t('chat.revert_title', { path })} load={() => checkpoints.changes(checkpoint.id, path)} loadDiff={() => checkpoints.diff(checkpoint.id, path)}
            onClose={() => setReverting(null)} onChatOnly={() => setReverting(null)}
            onFiles={() => checkpoints.restore(checkpoint.id, [path]).then(r => { setRestored({ count: r.changed.length, undo: r.undo, paths: [path] }); setReverting(null); })}
            onHunks={hunks => checkpoints.restoreHunks(checkpoint.id, hunks).then(r => { setRestored({ count: r.changed.length, undo: r.undo, paths: Object.keys(hunks) }); setReverting(null); })} />
        );
      })()}
      {notice && <Alert tone="ok" icon="info" className="vesper-chat-alert" onDismiss={() => setNotice(null)}>{t(notice.key, notice.params)}</Alert>}
      {suggestions.length > 0 && (
        <ItemGroup label={t('chat.keys.commands')} className="vesper-slash-menu">
          {suggestions.map((c, i) => (
            <Item key={c.command} active={i === Math.min(picked, suggestions.length - 1)} onClick={() => complete(c)}>
              <ItemContent>
                <ItemTitle><TypographyInlineCode>{c.usage}</TypographyInlineCode></ItemTitle>
                <ItemDescription>{c.native ? c.description : t(`slash.${c.command}`, {}, c.description)}</ItemDescription>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      )}
      <SpectateBar cast={cast} />
      {pics.drawing && <Row gap={2} className="vesper-mind-live"><Spinner size={14} /><TypographyMuted>{t(pics.drawing === 'caption' ? 'pics.describing' : 'pics.drawing')}</TypographyMuted></Row>}
      {pics.ui}
      <MindLive cast={cast} />
      <VnChoices cast={cast} onPick={text => setDraft(text)} />
      {!dockComposer && !(visual.enabled && !panelOpen && !narrow) && composer}

      {panelOpen && panelKind === 'canvas' && wide && live.open && live.canvas && !canvas && !live.picker && <QuestionCard chat={chat} />}
      <PiDialog chat={chat} asker={(() => {
        const who = cast.active ? (cast.members.find(m => m.id === cast.current.id) ?? cast.character) : null;
        return who ? { name: who.name, avatar: who.avatar ? fileUrl(who.avatar) : undefined } : undefined;
      })()} />
      {bigEditor && <DraftEditor draft={draft} onDraft={setDraft} onClose={() => { setBigEditor(false); focusComposer(); }} />}
      {providersOpen && <ProvidersPanel chat={chat} onClose={() => setProvidersOpen(false)} onChanged={loadModels} />}
      {panel && <ChatPanel panel={panel} chat={chat} chatId={chatId} onClose={() => setPanel(null)} onModelsChanged={loadModels} />}
      {sending !== null && <SendToNoteDialog markdown={sending.markdown} entryId={sending.entryId} chatId={chatId} onClose={() => setSending(null)} />}
    </Stack>
  );
}