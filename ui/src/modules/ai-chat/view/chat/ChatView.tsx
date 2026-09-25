import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Lightbox } from '/ui/components/basics/lightbox/Lightbox.tsx';
import { TypographyInlineCode } from '/ui/components/basics/typography/Typography.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { errorText, t } from '../../../../i18n';
import { useChat } from '../../scripts/chat/useChat';
import { PiDialog } from './PiDialog';
import { ProvidersPanel } from './ProvidersPanel';
import { SendToNoteDialog } from './SendToNoteDialog';
import { ChatPanel } from './ChatPanels';
import { Item, ItemContent, ItemGroup, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { matching, piCommands, runSlash, type Panel, type SlashCommand, vesperCommands } from '../../scripts/chat/commands';
import { TranscriptView } from './TranscriptView';
import { ComposerBar, modelKey } from './ComposerBar';
import type { Mode } from '../../scripts/chat/mode';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView, type CodeRenderer } from '/ui/components/basics/markdown/Markdown.tsx';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '/ui/components/basics/resizable/Resizable.tsx';
import { useMediaQuery } from '/ui/components/basics/_shared/useMediaQuery.tsx';
import { runnable, type CanvasItem } from '../../scripts/chat/canvas';
import { Canvas } from './Canvas';
import { mermaidBlocks } from './Mermaid';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { DraftEditor, QueueList, ToolActivity } from './ComposerExtras';
import { printTranscript } from '../../scripts/chat/print';

type Attachment = { name: string; image?: { type: 'image'; data: string; mimeType: string }; text?: string };

// Images go to Pi as images; any other file is read as text into the message.
function readAttachment(file: File): Promise<Attachment> {
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onerror = () => fail(reader.error);
    if (file.type.startsWith('image/')) {
      reader.onload = () => done({ name: file.name, image: { type: 'image', data: String(reader.result).split(',')[1], mimeType: file.type } });
      reader.readAsDataURL(file);
    } else {
      reader.onload = () => done({ name: file.name, text: String(reader.result) });
      reader.readAsText(file);
    }
  });
}

// The unsent text is saved (debounced) so it waits on any device.
const DRAFT_SAVE_MS = 700;

export function ChatView({ chatId, initialDraft, onDraft, onNewChat, onRename, chatMode, onChatMode, workspace, onWorkspace, onNewChatIn }: {
  chatId: string; initialDraft: string; onDraft: (draft: string) => Promise<unknown>; onNewChat: () => void; onRename: (title: string) => Promise<unknown>;
  chatMode: Mode | null; onChatMode: (mode: Mode | '') => Promise<unknown>;
  workspace: string | null; onWorkspace: (path: string) => Promise<unknown>; onNewChatIn: (path: string) => Promise<unknown>;
}) {
  const chat = useChat(chatId, text => setDraft(text));
  const [draft, setDraftState] = useState(initialDraft);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>();
  const setDraft = (text: string) => {
    setDraftState(text);
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => onDraft(text).catch(() => {}), DRAFT_SAVE_MS);
  };
  useEffect(() => () => clearTimeout(saveTimer.current), []);
  const [models, setModels] = useState<any[]>([]);
  const [providersOpen, setProvidersOpen] = useState(false);
  const [sending, setSending] = useState<{ markdown: string; entryId?: string } | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState<{ key: string; params?: Record<string, string | number> } | null>(null);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [picked, setPicked] = useState(0);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [bigEditor, setBigEditor] = useState(false);
  const [preview, setPreview] = useState(false);
  // Ctrl+T / Ctrl+O, as in Pi: open every thinking block / every tool call.
  const [expand, setExpand] = useState({ thinking: false, tools: false });
  // ↑ / ↓ on an empty composer walk back through what the person sent.
  const [recall, setRecall] = useState(-1);
  const sentTexts = chat.transcript.messages.filter(m => m.role === 'user')
    .map(m => (typeof m.content === 'string' ? m.content : m.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('\n'))).filter(Boolean).reverse();
  // The attached image open in the lightbox (its edit replaces it).
  const [viewing, setViewing] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const attach = async (files: FileList | null) => {
    const read = await Promise.all([...(files ?? [])].map(readAttachment));
    setAttachments(list => [...list, ...read]);
  };
  const slash = () => {
    setDraft(draft.startsWith('/') ? draft : `/${draft}`);
    form.current?.querySelector('textarea')?.focus();
  };
  // The catalog plus Pi's own commands, once Pi is up for this chat.
  useEffect(() => {
    if (!chat.piState) return;
    Promise.all([vesperCommands(), piCommands(chat)]).then(([ours, pis]) => setCommands([...ours, ...pis]));
  }, [chat.piState === null]);
  const suggestions = matching(draft, commands);

  const loadModels = () => chat.run({ type: 'get_available_models' }).then(d => setModels(d.models ?? []), () => {});
  useEffect(() => { if (chat.piState) loadModels(); }, [chat.piState === null]);

  const pickModel = async (key: string) => {
    const model = models.find(m => modelKey(m) === key);
    if (!model) return;
    await chat.run({ type: 'set_model', provider: model.provider, modelId: model.id });
    await chat.refreshState();
  };
  const submit = async (later: 'steer' | 'followUp' = 'steer') => {
    setRecall(-1);
    setPreview(false);
    const text = draft.trim();
    if (!text && !attachments.length) return;
    setDraft('');
    setNotice(null);
    // `!command` runs in the chat's folder and its output joins the context; `!!command` stays out of it.
    const shell = /^(!!?)\s*(\S[\s\S]*)$/.exec(text);
    if (shell && !attachments.length) {
      chat.bash(shell[2], shell[1] === '!!').catch(() => setDraft(text));
      return;
    }
    if (text.startsWith('/')) {
      try {
        const outcome = await runSlash(chat, text, { chatId, newChat: onNewChat, rename: onRename });
        if (outcome !== undefined) {
          if (outcome && 'panel' in outcome) setPanel(outcome.panel);
          else if (outcome) setNotice({ key: outcome.notice, params: outcome.params });
          return;
        }
      } catch {
        setDraft(text);
        return;
      }
    }
    const files = attachments.filter(a => a.text !== undefined).map(a => `\n\n${a.name}:\n\`\`\`\n${a.text}\n\`\`\``).join('');
    const images = attachments.flatMap(a => (a.image ? [a.image] : []));
    const sent = attachments;
    setAttachments([]);
    chat.send(text + files, images, later).catch(() => { setDraft(text); setAttachments(sent); });
  };
  // The Canvas beside the conversation: a code block opened, previewed or run.
  const [canvas, setCanvasItem] = useState<CanvasItem | null>(null);
  const [canvasKey, setCanvasKey] = useState(0);
  const [canvasRatio, setCanvasRatio] = useState(0.55);
  const narrow = useMediaQuery('(max-width: 760px)');
  const setCanvas = (item: CanvasItem | null) => { setCanvasItem(item); setCanvasKey(k => k + 1); };
  const codeBlock: CodeRenderer = (lang, text) => mermaidBlocks(lang, text) ?? (
    <CodeView lang={lang} text={text} actions={<>
      <Button iconOnly size="sm" variant="ghost" icon="layers" title={t('canvas.open')} onClick={() => setCanvas({ lang, text })} />
      {runnable(lang) && <Button iconOnly size="sm" variant="ghost" icon="play" title={t('canvas.run')} onClick={() => setCanvas({ lang, text, run: true })} />}
    </>} />
  );
  const complete = (command: SlashCommand) => { setDraft(`/${command.command} `); setPicked(0); };
  const takeBack = () => chat.takeQueue().then(q => {
    const texts = [...q.steering, ...q.followUp];
    if (texts.length) setDraft([...texts, draft].filter(Boolean).join('\n\n'));
  }, () => {});
  // Esc as in Pi: the queue comes back into the composer, then the turn stops.
  const stop = () => takeBack().then(() => chat.abort()).catch(() => {});
  const onChatKey = (e: KeyboardEvent) => {
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 't') { e.preventDefault(); setExpand(x => ({ ...x, thinking: !x.thinking })); }
    else if (e.key === 'o') { e.preventDefault(); setExpand(x => ({ ...x, tools: !x.tools })); }
    else if (e.key === 'g') { e.preventDefault(); setBigEditor(open => !open); }
  };

  const transcript = (
    <TranscriptView transcript={chat.transcript} models={models} code={codeBlock} onSendToNote={setSending}
      onEdit={entryId => chat.edit(entryId).catch(() => {})}
      onFork={entryId => chat.fork(entryId).catch(() => {})}
      onRegenerate={(entryId, text) => chat.regenerate(entryId, text).catch(() => {})} expand={expand} />
  );

  return (
    <Stack as="section" gap={0} className="vesper-chat" onKeyDown={onChatKey}>
      <Row as="header" wrap className="vesper-chat-header">
        <Button size="sm" onClick={() => setProvidersOpen(true)}>{t('providers.title')}</Button>
        <Button size="sm" onClick={() => setPanel('system')}>{t('chat.panel.system')}</Button>
        <Button iconOnly size="sm" variant="ghost" icon="download" title={t('chat.export_pdf')}
          onClick={() => printTranscript(form.current?.closest('.vesper-chat')?.querySelector('.vesper-chat-transcript'), document.title)} />
      </Row>

      {canvas ? (
        <ResizablePanelGroup direction={narrow ? 'vertical' : 'horizontal'} ratio={canvasRatio} onRatioChange={setCanvasRatio} min={0.25} max={0.8} className="vesper-chat-split">
          <ResizablePanel>{transcript}</ResizablePanel>
          <ResizableHandle direction={narrow ? 'vertical' : 'horizontal'} label={t('canvas.resize')} />
          <ResizablePanel slot="last"><Canvas key={canvasKey} item={canvas} chatId={chatId} onClose={() => setCanvas(null)} /></ResizablePanel>
        </ResizablePanelGroup>
      ) : transcript}
      {chat.error && <Alert tone="err" icon="warning" className="vesper-chat-alert">{errorText(chat.error)}</Alert>}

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
      <Stack as="form" elRef={form} className="vesper-chat-composer" onSubmit={e => { e.preventDefault(); submit(); }}>
        <ToolActivity tools={chat.transcript.tools} />
        <QueueList queue={chat.transcript.queue} onCancel={(kind, i) => chat.unqueue(kind, i).catch(() => {})} onTakeBack={takeBack} />
        {preview && <Markdown text={draft || ' '} code={codeBlock} className="vesper-chat-preview" />}
        <Textarea hidden={preview} rows={3} value={draft} placeholder={t('chat.placeholder')}
          onInput={(e: any) => { setRecall(-1); setDraft(e.currentTarget.value); }}
          onKeyDown={(e: KeyboardEvent) => {
            if (suggestions.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
              e.preventDefault();
              setPicked(p => (p + (e.key === 'ArrowDown' ? 1 : suggestions.length - 1)) % suggestions.length);
            } else if (suggestions.length && (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && draft !== `/${suggestions[picked]?.command}`))) {
              e.preventDefault();
              complete(suggestions[Math.min(picked, suggestions.length - 1)]);
            } else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(e.altKey ? 'followUp' : 'steer'); }
            else if (e.key === 'Escape' && chat.transcript.busy) stop();
            else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !suggestions.length && (!draft || recall >= 0)) {
              const next = recall + (e.key === 'ArrowUp' ? 1 : -1);
              if (next >= sentTexts.length || (next < 0 && recall < 0)) return;
              e.preventDefault();
              setRecall(next);
              setDraft(next < 0 ? '' : sentTexts[next]);
            }
          }} />
        {attachments.length > 0 && (
          <Row gap={1} wrap>
            {attachments.map((a, i) => (
              <Badge key={i} variant="outline" removeLabel={t('chat.unattach')} onRemove={() => setAttachments(list => list.filter((_, j) => j !== i))}>
                {a.image
                  ? <img class="vesper-chat-attachment-thumb" src={`data:${a.image.mimeType};base64,${a.image.data}`} alt={a.name} title={t('chat.image_edit')} onClick={() => setViewing(i)} />
                  : <Icon name="file-text" size={13} />} {a.name}
              </Badge>
            ))}
            {attachments.length > 1 && <Button iconOnly size="sm" variant="ghost" icon="trash" title={t('chat.unattach_all')} onClick={() => setAttachments([])} />}
          </Row>
        )}
        {viewing !== null && attachments[viewing]?.image && (
          <Lightbox src={`data:${attachments[viewing].image!.mimeType};base64,${attachments[viewing].image!.data}`} alt={attachments[viewing].name}
            onClose={() => setViewing(null)}
            onSave={url => {
              const [head, data] = url.split(',');
              const mimeType = /data:([^;]+)/.exec(head)![1];
              setAttachments(list => list.map((a, j) => (j === viewing ? { ...a, image: { type: 'image', data, mimeType } } : a)));
              setViewing(null);
            }} />
        )}
        <input ref={fileInput} type="file" multiple hidden onChange={(e: any) => { attach(e.currentTarget.files); e.currentTarget.value = ''; }} />
        <ComposerBar chat={chat} models={models} onPickModel={pickModel} onAttach={() => fileInput.current?.click()} onSlash={slash}
          chatMode={chatMode} onChatMode={onChatMode} workspace={workspace} onWorkspace={onWorkspace} onNewChatIn={onNewChatIn} canSend={!!draft.trim() || attachments.length > 0}
          onStop={stop} onFollowUp={() => submit('followUp')} preview={preview} onPreview={() => setPreview(p => !p)} onBigEditor={() => setBigEditor(true)} />
      </Stack>

      <PiDialog chat={chat} />
      {bigEditor && <DraftEditor draft={draft} onDraft={setDraft} onClose={() => { setBigEditor(false); form.current?.querySelector('textarea')?.focus(); }} />}
      {providersOpen && <ProvidersPanel chat={chat} onClose={() => setProvidersOpen(false)} onChanged={loadModels} />}
      {panel && <ChatPanel panel={panel} chat={chat} chatId={chatId} onClose={() => setPanel(null)} onModelsChanged={loadModels} />}
      {sending !== null && <SendToNoteDialog markdown={sending.markdown} entryId={sending.entryId} chatId={chatId} onClose={() => setSending(null)} />}
    </Stack>
  );
}
