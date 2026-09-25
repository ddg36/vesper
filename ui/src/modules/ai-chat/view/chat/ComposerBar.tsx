// The row under the composer: attach, slash commands, time since the chat
// was last used, the model, then the mode (+ effort) and send.
import { useEffect, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { errorText, t } from '../../../../i18n';
import { MODE_ICONS, MODES, type Mode, useDefaultMode } from '../../scripts/chat/mode';
import type { Chat } from '../../scripts/chat/useChat';
import { WorkspacePicker } from './WorkspacePicker';
import { TokenMeter } from './ComposerExtras';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';

export const modelKey = (m: any) => (m ? `${m.provider}/${m.id}` : '');

const MINUTE = 60_000;

function ago(ms: number) {
  if (ms < MINUTE) return t('chat.idle_now');
  if (ms < 60 * MINUTE) return `${Math.floor(ms / MINUTE)}m`;
  if (ms < 24 * 60 * MINUTE) return `${Math.floor(ms / (60 * MINUTE))}h`;
  return `${Math.floor(ms / (24 * 60 * MINUTE))}d`;
}

function IdleClock({ chat }: { chat: Chat }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const last = Math.max(0, ...chat.transcript.messages.map(m => m.timestamp ?? 0));
  if (!last) return null;
  return (
    <Row as="span" gap={1} className="vesper-composer-idle" title={t('chat.idle_title')}>
      <Icon name="clock" size={15} />
      {chat.transcript.busy ? t('chat.idle_now') : ago(now - last)}
    </Row>
  );
}

function ModelPicker({ chat, models, onPick }: { chat: Chat; models: any[]; onPick: (key: string) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const model = chat.piState?.model;
  const level = chat.piState?.thinkingLevel;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>
        <Button size="sm" variant="ghost" className="vesper-composer-model" disabled={!models.length}>
          {model ? (model.name ?? model.id) : t(models.length ? 'chat.pick_model' : 'chat.no_models')}
          {model?.reasoning && level && <span class="vesper-composer-dim">{t(`chat.effort.${level}`)}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="vesper-composer-menu"><Stack gap={1}>
        {models.map(m => (
          <Item key={modelKey(m)} active={modelKey(m) === modelKey(model)} onClick={() => onPick(modelKey(m)).then(() => setOpen(false))}>
            <ItemContent>
              <ItemTitle>{m.name ?? m.id}</ItemTitle>
              <ItemDescription>{m.provider}</ItemDescription>
            </ItemContent>
          </Item>
        ))}
      </Stack></PopoverContent>
    </Popover>
  );
}

function ModeMenu({ chat, chatMode, onChatMode }: { chat: Chat; chatMode: Mode | null; onChatMode: (mode: Mode | '') => Promise<unknown> }) {
  const fallback = useDefaultMode();
  const [open, setOpen] = useState(false);
  const [levels, setLevels] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const failed = (err: any) => setError(err?.code ?? String(err));
  const mode = chatMode ?? fallback.mode;
  const scope = chatMode ? 'chat' : 'all';
  const reasoning = !!chat.piState?.model?.reasoning;
  useEffect(() => {
    if (open && reasoning) chat.run({ type: 'get_available_thinking_levels' }).then(d => setLevels(d.levels ?? []), () => {});
  }, [open, reasoning]);

  const pick = (next: Mode) => {
    setError(null);
    (scope === 'chat' ? onChatMode(next) : fallback.set(next)).then(() => setOpen(false), failed);
  };
  const setScope = (next: string | null) => {
    setError(null);
    if (next === 'chat' && !chatMode) onChatMode(fallback.mode).catch(failed);
    if (next === 'all' && chatMode) onChatMode('').catch(failed);
  };
  const level = chat.piState?.thinkingLevel;
  const setLevel = async (index: number) => {
    await chat.run({ type: 'set_thinking_level', level: levels[index] }).then(chat.refreshState, failed);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger>
        <Button size="sm" variant="ghost" icon={MODE_ICONS[mode]} title={t('chat.mode.title')}>{t(`chat.mode.${mode}`)}</Button>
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
        {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
        {reasoning && levels.length > 1 && (
          <>
            <Separator />
            <Stack className="vesper-composer-effort">
              <Row as="span" gap={1}><Icon name="brain" size={15} /> {t('chat.effort.title')}</Row>
              <Slider value={[Math.max(0, levels.indexOf(level))]} min={0} max={levels.length - 1} step={1}
                format={(i: number) => t(`chat.effort.${levels[i]}`)} label={t('chat.effort.title')}
                onValueChange={([i]: number[]) => { if (levels[i] !== level) setLevel(i); }} />
            </Stack>
          </>
        )}
      </Stack></PopoverContent>
    </Popover>
  );
}

export function ComposerBar({ chat, models, onPickModel, onAttach, onSlash, chatMode, onChatMode, workspace, onWorkspace, onNewChatIn, canSend, onStop, onFollowUp, preview, onPreview, onBigEditor }: {
  chat: Chat; models: any[]; onPickModel: (key: string) => Promise<unknown>; onAttach: () => void; onSlash: () => void;
  chatMode: Mode | null; onChatMode: (mode: Mode | '') => Promise<unknown>;
  workspace: string | null; onWorkspace: (path: string) => Promise<unknown>; onNewChatIn: (path: string) => Promise<unknown>; canSend: boolean;
  onStop: () => void; onFollowUp: () => void; preview: boolean; onPreview: () => void; onBigEditor: () => void;
}) {
  const busy = chat.transcript.busy;
  return (
    <Row gap={1} wrap>
      <Button iconOnly icon="plus" variant="ghost" title={t('chat.attach')} onClick={onAttach} />
      <Button iconOnly variant="ghost" title={t('chat.keys.commands')} onClick={onSlash}><span class="vesper-composer-slash">/</span></Button>
      <Toggle pressed={preview} onPressedChange={onPreview} title={t('chat.preview')} aria-label={t('chat.preview')}><Icon name="eye" size={16} /></Toggle>
      <Button iconOnly variant="ghost" icon="maximize" title={t('chat.draft_editor_open')} onClick={onBigEditor} />
      <WorkspacePicker workspace={workspace} locked={chat.transcript.messages.length > 0} onPick={onWorkspace} onNewChatIn={onNewChatIn} />
      <IdleClock chat={chat} />
      <ModelPicker chat={chat} models={models} onPick={onPickModel} />
      <TokenMeter transcript={chat.transcript} contextWindow={chat.piState?.model?.contextWindow} />
      <Spacer />
      <ModeMenu chat={chat} chatMode={chatMode} onChatMode={onChatMode} />
      {busy && <Button iconOnly icon="stop" variant="ghost" title={t('chat.stop')} onClick={onStop} />}
      {busy && <Button iconOnly icon="clock" variant="ghost" disabled={!canSend} title={t('chat.follow_up')} onClick={onFollowUp} />}
      <Button type="submit" iconOnly icon="send" variant="primary" disabled={!canSend} title={busy ? t('chat.steer') : t('chat.send')} />
    </Row>
  );
}
