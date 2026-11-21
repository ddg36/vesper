// The chat's dockable workspace. Everything visible here comes from Vesper
// basics: Pi tool calls, the existing Terminal tab/PTY, and checkpoint diffs.
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Console } from '/ui/components/basics/console/Console.tsx';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '/ui/components/basics/empty/Empty.tsx';
import { Item, ItemContent, ItemGroup, ItemMedia, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { errorText, t } from '../../../../i18n';
import { navigate } from '../../../../navigate';
import { type Transcript, blocks, resultText } from '../../scripts/chat/transcript';
import { WORKSPACE_PANELS, type WorkspacePanel, type WorkspaceDirection } from '../../scripts/chat/workspace';
import { type Change, readableDiff } from '../../scripts/chat/checkpoints';
import type { useCheckpoints } from '../../scripts/chat/useCheckpoints';
import { ToolCallView, type CallView } from './ToolCallView';

type Checkpoints = ReturnType<typeof useCheckpoints>;

function AgentActivity({ transcript }: { transcript: Transcript }) {
  const tools = useMemo(() => {
    const results = new Map(transcript.messages.filter(m => m.role === 'toolResult' && m.toolCallId).map(m => [m.toolCallId!, m]));
    const collected: { key: string; call: CallView }[] = [];
    for (const message of transcript.messages) {
      if (message.role === 'assistant') for (const block of blocks(message)) {
        if (block.type !== 'toolCall') continue;
        const live = transcript.tools[block.id];
        const result = results.get(block.id);
        collected.push({ key: block.id, call: {
          name: block.name, args: live?.args ?? block.arguments,
          status: live?.status ?? (result ? result.isError ? 'error' : 'done' : transcript.busy ? 'running' : 'cancelled'),
          output: live?.output ?? (result ? resultText(result) : ''),
          images: live?.images, details: live?.details ?? result?.details,
          startedAt: live?.startedAt, endedAt: live?.endedAt,
        } });
      }
      if (message.role === 'bashExecution' && message.command) collected.push({
        key: `bash:${message.timestamp ?? collected.length}`,
        call: { name: 'bash', args: { command: message.command }, output: message.output ?? '',
          status: message.cancelled ? 'cancelled' : message.exitCode ? 'error' : 'done' },
      });
    }
    return collected.slice(-80).reverse();
  }, [transcript.messages, transcript.tools, transcript.busy]);

  if (!tools.length) return (
    <Empty><EmptyHeader><EmptyMedia icon="terminal" /><EmptyTitle>{t('chat.dock.no_activity')}</EmptyTitle></EmptyHeader></Empty>
  );
  return <Stack gap={2} overflow="scroll-y" className="vesper-chat-workspace-scroll" aria-label={t('chat.dock.activity')}>
    {tools.map(({ key, call }) => <ToolCallView key={key} call={call} open={call.status === 'running'} />)}
  </Stack>;
}

function ChangesPanel({ checkpoints, chatId }: { checkpoints: Checkpoints; chatId: string }) {
  const files = useMemo(() => {
    const unique = new Map<string, { path: string; id: string }>();
    for (const [id, tool] of [...checkpoints.byTool].reverse()) {
      if (!unique.has(tool.path)) unique.set(tool.path, { path: tool.path, id: tool.checkpoint.id });
    }
    return [...unique.values()];
  }, [checkpoints.byTool]);
  const [selected, setSelected] = useState<{ path: string; id: string } | null>(null);
  const [loaded, setLoaded] = useState<{ diff: string; changes: Change[] } | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState('');

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setLoading(true); setFailure(''); setLoaded(null);
    Promise.all([checkpoints.diff(selected.id, selected.path), checkpoints.changes(selected.id, selected.path)])
      .then(([diff, changes]) => { if (!cancelled) setLoaded({ diff, changes }); },
        (err: any) => { if (!cancelled) setFailure(err?.code ?? String(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [selected?.id, selected?.path, chatId]);

  if (!files.length) return (
    <Empty><EmptyHeader><EmptyMedia icon="file" /><EmptyTitle>{t('chat.dock.no_changes')}</EmptyTitle></EmptyHeader></Empty>
  );
  return <Stack gap={2} grow overflow="scroll-y" className="vesper-chat-workspace-scroll">
    <Row gap={2} align="center">
      <TypographyMuted>{t('chat.dock.files', { count: files.length })}</TypographyMuted>
      <Spacer />
      <Badge variant="secondary">{files.length}</Badge>
    </Row>
    <ItemGroup label={t('chat.dock.changes')}>
      {files.map(file => <Item key={file.path} active={selected?.path === file.path}
        title={file.path} onClick={() => setSelected(file)}>
        <ItemMedia icon="file" />
        <ItemContent><ItemTitle>{file.path}</ItemTitle></ItemContent>
      </Item>)}
    </ItemGroup>
    {selected && <Stack gap={2}>
      <Row align="center" gap={2} wrap>
        <TypographyMuted className="vesper-chat-workspace-file">{selected.path}</TypographyMuted>
        <Spacer />
        <Button size="sm" variant="outline" icon="code" onClick={() => navigate({ view: 'editor', id: selected.path })}>
          {t('chat.dock.open_editor')}
        </Button>
      </Row>
      {loading && <Spinner size={16} />}
      {failure && <Alert tone="err" icon="warning">{errorText(failure)}</Alert>}
      {loaded && (loaded.diff
        ? <Console variant="window" title={t('chat.dock.diff')} outputLang="diff" output={readableDiff(loaded.diff)} />
        : <TypographyMuted>{t('chat.dock.no_diff')}</TypographyMuted>)}
    </Stack>}
  </Stack>;
}

// Lazily load xterm only if Terminal is requested. Its registry and socket are
// shared with the standalone Terminal tab, never copied into Chat.
function EmbeddedTerminal() {
  const [Terminal, setTerminal] = useState<ComponentType | null>(null);
  useEffect(() => {
    let active = true;
    import('../../../terminal/view/TerminalTab').then(mod => {
      if (active) setTerminal(() => mod.TerminalTab);
    });
    return () => { active = false; };
  }, []);
  return Terminal ? <Terminal /> : <Stack grow align="center" justify="center"><Spinner size={18} /></Stack>;
}

export function ChatWorkspacePanels({ kind, direction, onSelect, onDirection, onClose, transcript, checkpoints, chatId, canvas, compactCanvas = false }: {
  kind: WorkspacePanel;
  direction: WorkspaceDirection;
  onSelect: (kind: WorkspacePanel) => void;
  onDirection: (direction: WorkspaceDirection) => void;
  onClose: () => void;
  transcript: Transcript;
  checkpoints: Checkpoints;
  chatId: string;
  canvas: any;
  /** Live Canvas has its own header: don't spend another row on dock navigation. */
  compactCanvas?: boolean;
}) {
  return <Stack gap={0} grow h="fill" className="vesper-chat-workspace-panel">
    {!compactCanvas && <Row gap={1} align="center" className="vesper-chat-workspace-toolbar">
      <Tabs value={kind} onValueChange={onSelect}>
        <TabsList size="sm" variant="underline">
          {WORKSPACE_PANELS.map(panel => <TabsTrigger key={panel.id} value={panel.id} icon={panel.icon}
            label={t(panel.key)} />)}
        </TabsList>
      </Tabs>
      <Spacer />
      <Button iconOnly size="sm" variant="ghost" icon={direction === 'horizontal' ? 'split' : 'menu'}
        title={t(direction === 'horizontal' ? 'chat.dock.below' : 'chat.dock.right')}
        onClick={() => onDirection(direction === 'horizontal' ? 'vertical' : 'horizontal')} />
      <Button iconOnly size="sm" variant="ghost" icon="close" title={t('common.close')} onClick={onClose} />
    </Row>}
    <Stack gap={0} grow minH={0} className="vesper-chat-workspace-body">
      <Stack gap={0} grow h="fill" hidden={kind !== 'canvas'} className="vesper-chat-workspace-content">{canvas}</Stack>
      {kind === 'terminal' && <EmbeddedTerminal />}
      {kind === 'activity' && <AgentActivity transcript={transcript} />}
      {kind === 'changes' && <ChangesPanel checkpoints={checkpoints} chatId={chatId} />}
    </Stack>
  </Stack>;
}
