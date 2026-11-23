// The row under the composer: attach, slash commands, the chat's clock
// (how long it stays fast), the model, then the mode (+ effort) and send.
// Fixed: estado real de Pi, indicador herramientas activas y tiempo de turno
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { WORKSPACE_PANELS, type WorkspacePanel } from '../../scripts/chat/workspace';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { keepChatThinking, keepChatLocalBudget } from '../../scripts/chat/thinking.ts';
import { errorText, t } from '../../../../i18n';
import { MODE_ICONS, MODES, type Mode, useDefaultMode } from '../../scripts/chat/mode';
import type { Chat } from '../../scripts/chat/useChat';
import { isLocal, type RouterPrefs, spentToday } from '../../scripts/chat/router';
import { WorkspacePicker } from './WorkspacePicker';
import { PulseClock } from './PulseClock';
import { PiExtensionWidgets, PiExtensionStatuses, PiExtensionNotices } from './PiExtensionUi.tsx';
import type { Slot } from '../../scripts/chat/pulse.ts';
import { PiStatusIndicator } from './PiStatusIndicator';
import { CodexQuotaIndicator } from './CodexQuotaIndicator';
import { ToolActivity } from './ComposerExtras';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';

export const modelKey = (m: any) => (m? `${m.provider}/${m.id}` : '');

function ModelPicker({ chat, models, onPick, router, onRouter }: { chat: Chat; models: any[]; onPick: (key: string) => Promise<unknown>; router: RouterPrefs; onRouter: (next: Partial<RouterPrefs>) => void }) {
 const [open, setOpen] = useState(false);
 const model = chat.piState?.model;
 return (
 <Popover open={open} onOpenChange={setOpen}>
 <PopoverTrigger>
 <Button size="sm" variant="ghost" icon="cpu" className="vesper-composer-model"
   aria-label={`${t('chat.pick_model')}: ${model?.name ?? model?.id ?? t('chat.no_models')}`}
   title={`${router.on ? t('chat.router_auto') + ' · ' : ''}${model?.name ?? model?.id ?? t(models.length ? 'chat.pick_model' : 'chat.no_models')}`}
   disabled={!models.length}>
   <span class="vesper-compact-label">
     {router.on && <span class="vesper-composer-dim">{t('chat.router_auto')} ·</span>}
     {model? (model.name?? model.id) : t(models.length? 'chat.pick_model' : 'chat.no_models')}
   </span>
 </Button>
 </PopoverTrigger>
 <PopoverContent className="vesper-composer-menu"><Stack gap={1}>
 <Item active={router.on} onClick={() => onRouter({ on:!router.on })}>
 <ItemMedia icon="shuffle" />
 <ItemContent>
 <ItemTitle>{t('chat.router_auto')}</ItemTitle>
 <ItemDescription>{t('chat.router_about', { spent: spentToday().toFixed(2), budget: router.budget })}</ItemDescription>
 </ItemContent>
 </Item>
 {router.on && (
 <Row as="label" gap={2} className="vesper-composer-budget">
 {t('chat.router_budget_label')}
 <Input type="number" size="sm" min={0} step={0.5} value={router.budget}
 onChange={(e: any) => { const n = Number(e.currentTarget.value); if (Number.isFinite(n) && n >= 0) onRouter({ budget: n }); }} />
 </Row>
 )}
 <Separator />
 {models.map(m => (
 <Item key={modelKey(m)} active={!router.on && modelKey(m) === modelKey(model)} onClick={() => onPick(modelKey(m)).then(() => setOpen(false))}>
 <ItemContent>
 <ItemTitle>{m.name?? m.id}</ItemTitle>
 <ItemDescription>{m.provider}{isLocal(m)? ` · ${t('chat.router_local')}` : ''}</ItemDescription>
 </ItemContent>
 </Item>
 ))}
 </Stack></PopoverContent>
 </Popover>
 );
}

/** llama.cpp uses a completion token budget; APIs use Pi's native reasoning
 * levels. Never convert a local token count into Codex's abstract "effort". */
const LOCAL_BUDGETS: (number | null)[] = [null, 0, 256, 1024, 2048, 4096, 8192, -1];
const localBudgetLabel = (budget: number | null) => budget === null ? t('chat.reasoning.server_default')
 : budget === -1 ? t('chat.reasoning.unlimited')
 : budget === 0 ? t('chat.effort.off') : `${budget.toLocaleString()} ${t('chat.reasoning.tokens')}`;
const apiLevelLabel = (level: string) => level === 'off' ? t('chat.reasoning.api_none') : t(`chat.effort.${level}`);

/** Dynamic Pi reasoning control. API effort is an abstract provider-native
 * level; verified llama.cpp uses an actual completion budget in tokens. */
function ReasoningMenu({ chat, chatId }: { chat: Chat; chatId?: string }) {
 const [open, setOpen] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const [saving, setSaving] = useState(false);
 const failed = (err: any) => setError(err?.code ?? String(err));
 const model = chat.piState?.model;
 const key = modelKey(model);
 const providerLabel = model?.provider === 'openai-codex' ? 'Codex'
  : model?.provider === 'openai' ? 'OpenAI API'
  : model?.provider === 'google' ? 'Gemini API' : model?.provider ?? 'API';
 const local = chat.reasoningBackend === 'llama.cpp';
 const api = chat.reasoningBackend === 'api';
 const levels = chat.reasoningLevels;
 const actualLevel = chat.piState?.thinkingLevel;
 const level = levels.includes(actualLevel) ? actualLevel : chat.reasoningSelectedLevel;
 const supported = Boolean(model?.reasoning) && levels.length > 0;
 const budget = chat.reasoningBudget;
 const changeLevel = async (next: string) => {
  if (saving || !levels.includes(next) || next === level) return;
  setError(null); setSaving(true);
  try {
   await chat.run({ type: 'provider', operation: 'reasoning', level: next, provider: model?.provider, modelId: model?.id });
   if (chatId && key) keepChatThinking(chatId, key, next);
   await chat.refreshState();
  } catch (err) { failed(err); }
  finally { setSaving(false); }
 };
 const changeBudget = async (index: number) => {
  const next = LOCAL_BUDGETS[index];
  if (saving || next === undefined || next === budget) return;
  setError(null); setSaving(true);
  try {
   await chat.setLocalReasoningBudget(next);
   if (chatId && key) keepChatLocalBudget(chatId, key, next);
  } catch (err) { failed(err); }
  finally { setSaving(false); }
 };
 if (!local && !(api && supported)) return null;
 return <Popover open={open} onOpenChange={setOpen}>
  <PopoverTrigger>
   <Button size="sm" variant="ghost" icon="brain" className="vesper-composer-reasoning"
     title={`${local ? t('chat.reasoning.local_title') : t('chat.reasoning.api_label')}: ${local ? localBudgetLabel(budget) : level ? apiLevelLabel(level) : t('chat.reasoning.api_label')}`}
     aria-label={local ? t('chat.reasoning.local_title') : t('chat.reasoning.api_label')}>
    <span class="vesper-compact-label">{local ? localBudgetLabel(budget) : level ? apiLevelLabel(level) : t('chat.reasoning.api_label')}</span>
   </Button>
  </PopoverTrigger>
  <PopoverContent align="end" className="vesper-composer-menu vesper-composer-reasoning-menu"><Stack gap={2}>
   <Row as="span" gap={1}><Icon name="brain" size={15} /> {local ? t('chat.reasoning.local_title') : t('chat.reasoning.api_title', { provider: providerLabel })}</Row>
   <TypographyMuted>{t(local ? 'chat.reasoning.local_about' : 'chat.reasoning.api_about')}</TypographyMuted>
   {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
   {local ? <>
    <Slider value={[Math.max(0, LOCAL_BUDGETS.indexOf(budget))]} min={0} max={LOCAL_BUDGETS.length - 1} step={1}
     disabled={saving} format={(index: number) => localBudgetLabel(LOCAL_BUDGETS[index])}
     label={t('chat.reasoning.local_title')} onValueChange={([index]: number[]) => { void changeBudget(index); }} />
    <span class="vesper-composer-dim">{localBudgetLabel(budget)}</span>
   </> : <NativeSelect aria-label={t('chat.reasoning.api_label')} value={levels.includes(level) ? level : levels[0] ?? ''}
      disabled={saving || levels.length === 0} onChange={(e: any) => { void changeLevel(e.currentTarget.value); }}>
      {levels.map(l => <option key={l} value={l}>{apiLevelLabel(l)}</option>)}
     </NativeSelect>}
  </Stack></PopoverContent>
 </Popover>;
}

/** Permission and editing mode is separate from Pi's reasoning effort. */
function ModeMenu({ chatMode, onChatMode }: { chatMode: Mode | null; onChatMode: (mode: Mode | '') => Promise<unknown> }) {
 const fallback = useDefaultMode();
 const [open, setOpen] = useState(false);
 const [error, setError] = useState<string | null>(null);
 const failed = (err: any) => setError(err?.code ?? String(err));
 const mode = chatMode ?? fallback.mode;
 const scope = chatMode ? 'chat' : 'all';
 const pick = (next: Mode) => {
  setError(null);
  (scope === 'chat' ? onChatMode(next) : fallback.set(next)).then(() => setOpen(false), failed);
 };
 const setScope = (next: string | null) => {
  setError(null);
  if (next === 'chat' && !chatMode) onChatMode(fallback.mode).catch(failed);
  if (next === 'all' && chatMode) onChatMode('').catch(failed);
 };
 return (
 <Popover open={open} onOpenChange={setOpen}>
 <PopoverTrigger>
 <Button size="sm" variant="ghost" icon={MODE_ICONS[mode]}
   title={`${t('chat.mode.title')}: ${t(`chat.mode.${mode}`)}`}
   aria-label={`${t('chat.mode.title')}: ${t(`chat.mode.${mode}`)}`}>
   <span class="vesper-compact-label">{t(`chat.mode.${mode}`)}</span>
 </Button>
 </PopoverTrigger>
 <PopoverContent align="end" className="vesper-composer-menu vesper-composer-modes"><Stack gap={1}>
 <ToggleGroup value={scope} onValueChange={setScope}>
 <ToggleGroupItem value="chat">{t('chat.mode.this_chat')}</ToggleGroupItem>
 <ToggleGroupItem value="all">{t('chat.mode.all_chats')}</ToggleGroupItem>
 </ToggleGroup>
 {MODES.map(m => (
 <Item key={m} active={m === mode} onClick={() => pick(m)}>
 <ItemMedia icon={MODE_ICONS[m]} />
 <ItemContent>
 <ItemTitle>{t(`chat.mode.${m}`)}</ItemTitle>
 <ItemDescription>{t(`chat.mode.${m}_about`)}</ItemDescription>
 </ItemContent>
 </Item>
 ))}
 {error && <Alert tone="err" icon="warning" onDismiss={() => setError(null)}>{errorText(error)}</Alert>}
 </Stack></PopoverContent>
 </Popover>
 );
}

export function ComposerBar({ editor, recordingOverlay, nearSend, chatId, chat, models, onPickModel, router, onRouter, onAttach, onSlash, chatMode, onChatMode, workspace, onWorkspace, onNewChatIn, canSend, hasMessage, onStop, onForceStop, stopping, forceStopAvailable, forceStopping, onFollowUp, preview, onPreview, onBigEditor, canvas, onCanvas, panelKind, onPanelChoice, extra, avatar, dialogs, canvasTools, onPromptSlot }: {
 editor: ComponentChildren;
 /** Full-width voice bar temporarily replaces editor/toolbars, without unmounting the draft. */
 recordingOverlay?: ComponentChildren;
 /** Primary composer actions immediately to the left of Send (Translate, Dictate). */
 nearSend?: ComponentChildren;
 chatId?: string; chat: Chat; onPromptSlot?: (slot: Slot | null) => void; models: any[]; onPickModel: (key: string) => Promise<unknown>; router: RouterPrefs; onRouter: (next: Partial<RouterPrefs>) => void; onAttach: () => void; onSlash: () => void;
 chatMode: Mode | null; onChatMode: (mode: Mode | '') => Promise<unknown>;
 workspace: string | null; onWorkspace: (path: string) => Promise<unknown>; onNewChatIn: (path: string) => Promise<unknown>; canSend: boolean; hasMessage: boolean;
 onStop: () => void; onForceStop?: () => void; stopping?: boolean; forceStopAvailable?: boolean; forceStopping?: boolean; onFollowUp: () => void; preview: boolean; onPreview: () => void; onBigEditor: () => void;
 canvas: boolean; onCanvas: () => void; panelKind: WorkspacePanel; onPanelChoice: (next: WorkspacePanel) => void; avatar?: any; dialogs?: any[];
 /** Before the send button (the Insert menu). */
 extra?: any;
 /** Optional second tool page when the Chat canvas is active. */
 canvasTools?: ComponentChildren;
}) {
 const [toolPage, setToolPage] = useState<'chat' | 'canvas'>('chat');
 useEffect(() => { setToolPage(canvasTools ? 'canvas' : 'chat'); }, [Boolean(canvasTools)]);
 const busy = chat.transcript.busy;
 const showStop = busy && !hasMessage;
 return (
 <div className="vesper-composer-layout">
   <div className={`vesper-composer-standard${recordingOverlay ? ' is-concealed' : ''}`}>
   <PiExtensionWidgets ui={chat.extensionUi} placement="aboveEditor" />
   <Row gap={1} align="end" className="vesper-composer-main">
     <div className="vesper-composer-editor">{editor}</div>
     <Row gap={1} align="end" className="vesper-composer-primary-actions">
       <ModelPicker chat={chat} models={models} onPick={onPickModel} router={router} onRouter={onRouter} />
       <ReasoningMenu chat={chat} chatId={chatId} />
       <ModeMenu chatMode={chatMode} onChatMode={onChatMode} />
       <Row gap={1} align="center" className="vesper-composer-send">
         {busy && hasMessage && <Button iconOnly icon="clock" variant="ghost" disabled={!canSend || stopping} title={t('chat.follow_up')} onClick={onFollowUp} />}
         {nearSend}
         {showStop ? (
           <Button type="button" iconOnly variant="danger" className="vesper-composer-stop-primary"
             icon={forceStopAvailable ? 'octagon-x' : stopping ? undefined : 'square'}
             disabled={stopping && (!forceStopAvailable || forceStopping)}
             title={forceStopAvailable ? t('chat.force_stop_title') : stopping ? t('chat.stopping') : t('chat.stop') + ' (Esc)'}
             aria-label={forceStopAvailable ? t('chat.force_stop') : stopping ? t('chat.stopping') : t('chat.stop')}
             onClick={forceStopAvailable ? onForceStop : onStop}>
             {stopping && !forceStopAvailable && <Spinner size={14} />}
           </Button>
         ) : <Button type="submit" iconOnly icon="send" variant="primary" disabled={!canSend || stopping}
           title={busy ? t('chat.steer') + ' · ' + t('chat.stop') + ' (Esc)' : t('chat.send')}
           aria-label={busy ? t('chat.steer') : t('chat.send')} />}
       </Row>
     </Row>
   </Row>
   <PiExtensionWidgets ui={chat.extensionUi} placement="belowEditor" />
   <PiExtensionNotices ui={chat.extensionUi} onDismiss={chat.dismissExtensionNotice} />
   <Row gap={1} scroll align="center" className="vesper-composer-tools vesper-composer-secondary" aria-label="Herramientas adicionales">
 {canvasTools && <Button iconOnly size="sm" variant={toolPage === 'chat' ? 'secondary' : 'ghost'} icon="chevronLeft" title="Chat tools" onClick={() => setToolPage('chat')} />}
 {toolPage === 'canvas' && canvasTools ? <Row gap={1} align="center" className="vesper-canvas-composer-tools">{canvasTools}</Row> : <>
 {avatar}
 <PiStatusIndicator chat={chat} dialogs={dialogs?? []} />
 <CodexQuotaIndicator chat={chat} />
 <Button iconOnly icon="attachment" variant="ghost" title={t('chat.attach')} onClick={onAttach} />
 <Button iconOnly variant="ghost" icon="terminal" title={t('chat.keys.commands')}
   aria-label={t('chat.keys.commands')} onClick={onSlash} />
 <Toggle pressed={preview} onPressedChange={onPreview} title={t('chat.preview')} aria-label={t('chat.preview')}><Icon name="eye" size={16} /></Toggle>
 <Row gap={0} align="center" className="vesper-chat-workspace-launcher">
  <Button iconOnly variant={canvas ? 'secondary' : 'ghost'} active={canvas} icon={WORKSPACE_PANELS.find(p => p.id === panelKind)?.icon ?? 'palette'}
    title={t('chat.dock.toggle', { panel: t(WORKSPACE_PANELS.find(p => p.id === panelKind)?.key ?? 'chat.dock.canvas') })}
    aria-label={t('chat.dock.toggle', { panel: t(WORKSPACE_PANELS.find(p => p.id === panelKind)?.key ?? 'chat.dock.canvas') })}
    onClick={onCanvas} />
  <DropdownMenu>
    <DropdownMenuTrigger>
      <Button iconOnly variant="ghost" size="sm" icon="chevronDown" aria-label={t('chat.dock.choose')} title={t('chat.dock.choose')} />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuLabel>{t('chat.dock.choose')}</DropdownMenuLabel>
      {WORKSPACE_PANELS.map(panel => <DropdownMenuItem key={panel.id} icon={panel.icon} onClick={() => onPanelChoice(panel.id)}>
        {t(panel.key)}{panel.id === panelKind && canvas ? ` · ${t('chat.dock.open')}` : ''}
      </DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>
 </Row>
 <Button iconOnly variant="ghost" icon="maximize" title={t('chat.draft_editor_open')} onClick={onBigEditor} />
 <WorkspacePicker workspace={workspace} locked={chat.transcript.messages.length > 0} onPick={onWorkspace} onNewChatIn={onNewChatIn} />
 <ToolActivity key={chatId} transcript={chat.transcript} />
 <PulseClock chat={chat} dialogs={dialogs?? []} onPromptSlot={onPromptSlot} />
 {extra}
 </>}
 {canvasTools && <Button iconOnly size="sm" variant={toolPage === 'canvas' ? 'secondary' : 'ghost'} icon="chevronRight" title="Canvas tools" onClick={() => setToolPage('canvas')} />}
 <PiExtensionStatuses ui={chat.extensionUi} />
   </Row>
   </div>
   {recordingOverlay}
 </div>
 );
}

const SKIP = 'vesper.chat.skip_thinking';
/** Off, at once, or after a few seconds of thought (a little reasoning, a quick answer). */
type Skip = 'off' | 'now' | 'late';
const LATE_MS = 5000;
const NEXT: Record<Skip, Skip> = { off: 'now', now: 'late', late: 'off' };
const skip = {
 mode: ((): Skip => { try { const v = localStorage.getItem(SKIP); return v === '1' || v === 'now' ? 'now' : v === 'late' ? 'late' : 'off'; } catch { return 'off'; } })(),
 /** Thoughts ended this session, every open chat counted. */
 count: 0,
 readers: new Set<() => void>(),
};
const told = () => skip.readers.forEach(r => r());

/** One click: every reply's thinking skipped ("Answer now" pressed on its own), at once or after a few seconds.
 *  The model keeps its thinking level and starts thinking, unlike thinking off; every open chat follows. */
export function QuickAnswer({ chat }: { chat: Chat }) {
 const [, redraw] = useState(0);
 useEffect(() => { const r = () => redraw(n => n + 1); skip.readers.add(r); return () => { skip.readers.delete(r); }; }, []);
 const mode = skip.mode;
 const messages = chat.transcript.messages as any[];
 const last = messages[messages.length - 1];
 const block = Array.isArray(last?.content) ? last.content[last.content.length - 1] : null;
 const thinking = Boolean(chat.transcript.busy && last?.role === 'assistant' && block?.type === 'thinking');
 const turn = `${messages.length}:${last?.timestamp ?? ''}`;
 const done = useRef('');
 const asking = useRef(false);
 const since = useRef({ turn: '', at: 0 });
 // Asked again as the thought grows: the first ask can come before llama.cpp knows the completion.
 useEffect(() => {
  if (mode === 'off' || !thinking || !chat.endThinking || done.current === turn) return;
  if (since.current.turn !== turn) since.current = { turn, at: Date.now() };
  const wait = mode === 'late' ? Math.max(0, since.current.at + LATE_MS - Date.now()) : 0;
  const timer = setTimeout(() => {
   if (asking.current || done.current === turn) return;
   asking.current = true;
   chat.endThinking!().then(() => { done.current = turn; skip.count++; told(); }, () => {}).finally(() => { asking.current = false; });
  }, wait);
  return () => clearTimeout(timer);
 }, [mode, thinking, turn, String(block?.thinking ?? '').length >> 6]);
 // Only llama.cpp supports Vesper's live reasoning_end endpoint. An API
 // model's Pi effort is chosen above; never advertise a stop-thinking button
 // that cannot work on Codex or Gemini.
 if (chat.reasoningBackend !== 'llama.cpp') return null;
 const toggle = () => {
  skip.mode = NEXT[mode];
  try { localStorage.setItem(SKIP, skip.mode); } catch {}
  told();
 };
 const title = `${t(mode === 'off' ? 'chat.quick_answer_off' : mode === 'now' ? 'chat.quick_answer_on' : 'chat.quick_answer_late')}${skip.count ? ` · ${t('chat.quick_answer_count', { n: skip.count })}` : ''}`;
 return <Button iconOnly variant={mode === 'off' ? 'ghost' : 'secondary'} icon='skipForward' active={mode !== 'off'} title={title} onClick={toggle} />;
}
