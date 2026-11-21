// The screens slash commands open, each a Dialog over the chat: session
// stats + usage, the session tree (fork, jump, label), Pi resources, model
// scope (favorites + thinking per model), Pi settings, project trust,
// sessions to resume, Pi's changelog and the chat's shortcuts.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Checkbox } from '/ui/components/basics/checkbox/Checkbox.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Kbd } from '/ui/components/basics/kbd/Kbd.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Markdown } from '/ui/components/basics/markdown/Markdown.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Switch } from '/ui/components/basics/switch/Switch.tsx';
import { Table, TableBody, TableCell, TableRow } from '/ui/components/basics/table/Table.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyH4, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { api } from '../../../../api';
import { errorText, t } from '../../../../i18n';
import type { Panel } from '../../scripts/chat/commands';
import type { Chat } from '../../scripts/chat/useChat';
import { selectManualModel } from '../../scripts/chat/modelSelection';
import { ProvidersPanel } from './ProvidersPanel';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';

type Props = { chat: Chat; chatId: string; onClose: () => void };

/** Loads once; `error` holds the backend code. */
function useLoad<T>(load: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = () => load().then(setData, (e: any) => setError(e.code ?? String(e)));
  useEffect(() => { reload(); }, deps);
  return { data, error, reload, setData };
}

function Frame({ title, onClose, error, children, className = '', bodyClassName = '' }: {
  title: string; onClose: () => void; error?: string | null; children: any;
  className?: string; bodyClassName?: string;
}) {
  return (
    <DialogContent open onOpenChange={onClose} className={`vesper-chat-panel ${className}`.trim()}>
      <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <Stack gap={1} className={`vesper-chat-panel-body ${bodyClassName}`.trim()}>{children}</Stack>
    </DialogContent>
  );
}

const num = (n: number | undefined) => (n ?? 0).toLocaleString();

const QUEUE_MODES = ['one-at-a-time', 'all'];

// How Pi runs this session: model, session file, queue delivery, compaction.
function Runtime({ chat }: { chat: Props['chat'] }) {
  const state = useLoad(() => chat.run({ type: 'get_state' }));
  const [error, setError] = useState<string | null>(null);
  const [compacting, setCompacting] = useState(false);
  const change = (command: Record<string, unknown>) =>
    chat.run(command).then(state.reload, (e: any) => setError(e.code ?? String(e)));
  const compact = () => { setCompacting(true); chat.run({ type: 'compact' }).then(state.reload, (e: any) => setError(e.code ?? String(e))).finally(() => setCompacting(false)); };
  const s = state.data;
  if (!s) return state.error ? <Alert tone="err" icon="warning">{errorText(state.error)}</Alert> : <Spinner />;
  const select = (value: string, options: string[], label: string, onPick: (v: string) => void) => (
    <NativeSelect value={value} aria-label={label} onChange={(e: any) => onPick(e.currentTarget.value)}>
      {options.map(o => <option key={o} value={o}>{t(`chat.runtime.${o}`, {}, o)}</option>)}
    </NativeSelect>
  );
  return (
    <Stack gap={2}>
      {error && <Alert tone="err" icon="warning">{errorText(error)}</Alert>}
      <Table><TableBody>
        <TableRow><TableCell>{t('chat.runtime.model')}</TableCell><TableCell>{s.model ? `${s.model.provider}/${s.model.id}` : '—'}{s.thinkingLevel ? ` · ${t(`chat.effort.${s.thinkingLevel}`)}` : ''}</TableCell></TableRow>
        <TableRow><TableCell>{t('chat.runtime.session')}</TableCell><TableCell className="vesper-pi-sessions-path">{s.sessionName ? `${s.sessionName} · ` : ''}{s.sessionFile ?? '—'}</TableCell></TableRow>
        <TableRow><TableCell>{t('chat.runtime.state')}</TableCell><TableCell>{t(s.isCompacting ? 'chat.runtime.compacting' : s.isStreaming ? 'chat.runtime.streaming' : 'chat.runtime.idle')} · {t('chat.runtime.pending', { count: s.pendingMessageCount ?? 0 })}</TableCell></TableRow>
        <TableRow><TableCell>{t('chat.runtime.steering')}</TableCell><TableCell>{select(s.steeringMode, QUEUE_MODES, t('chat.runtime.steering'), mode => change({ type: 'set_steering_mode', mode }))}</TableCell></TableRow>
        <TableRow><TableCell>{t('chat.runtime.follow_up')}</TableCell><TableCell>{select(s.followUpMode, QUEUE_MODES, t('chat.runtime.follow_up'), mode => change({ type: 'set_follow_up_mode', mode }))}</TableCell></TableRow>
        <TableRow><TableCell>{t('chat.runtime.auto_compaction')}</TableCell><TableCell>
          {select(s.autoCompactionEnabled ? 'on' : 'off', ['on', 'off'], t('chat.runtime.auto_compaction'), v => change({ type: 'set_auto_compaction', enabled: v === 'on' }))}
        </TableCell></TableRow>
      </TableBody></Table>
      <Row><Button size="sm" icon="layers" disabled={compacting || s.isStreaming} onClick={compact}>{t(compacting ? 'chat.runtime.compacting' : 'chat.runtime.compact_now')}</Button></Row>
    </Stack>
  );
}

function Stats({ chat, chatId, onClose }: Props) {
  const stats = useLoad(() => chat.run({ type: 'get_session_stats' }));
  const usage = useLoad(() => api<any>(`/ai-chat/chats/${chatId}/usage`));
  const s = stats.data;
  const u = usage.data;
  const rows: [string, string][] = s ? [
    [t('chat.stats.messages'), `${num(s.userMessages)} / ${num(s.assistantMessages)}`],
    [t('chat.stats.tool_calls'), num(s.toolCalls)],
    [t('chat.stats.tokens'), `${num(s.tokens?.input)} ↑ · ${num(s.tokens?.output)} ↓ · ${num(s.tokens?.cacheRead)} cache`],
    [t('chat.stats.cost'), `$${(s.cost ?? 0).toFixed(4)}`],
    [t('chat.stats.context'), s.contextUsage ? `${num(s.contextUsage.tokens)} / ${num(s.contextUsage.contextWindow)}` : '—'],
  ] : [];
  if (u) rows.push([t('chat.stats.runs'), t('chat.stats.runs_value', { runs: u.runs, cost: u.cost_usd.toFixed(4), seconds: Math.round(u.duration_ms / 1000) })]);
  return (
    <Frame title={t('chat.panel.stats')} onClose={onClose} error={stats.error ?? usage.error}>
      {!s ? <Spinner /> : (
        <Table><TableBody>{rows.map(([k, v]) => <TableRow key={k}><TableCell>{k}</TableCell><TableCell>{v}</TableCell></TableRow>)}</TableBody></Table>
      )}
      <Runtime chat={chat} />
    </Frame>
  );
}

/** One line per entry of the session tree: what it says, its label, and
 *  the actions a branch point allows. */
function entryText(entry: any): string {
  const m = entry.message;
  const content = typeof m?.content === 'string' ? m.content : (m?.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join(' ');
  return (content || entry.type || '').replace(/\s+/g, ' ').slice(0, 120);
}

function Tree({ chat, onClose }: Props) {
  const tree = useLoad(() => chat.run({ type: 'get_tree' }));
  const [error, setError] = useState<string | null>(null);
  const [labeling, setLabeling] = useState<{ id: string; text: string } | null>(null);
  const act = (command: Record<string, unknown>) => chat.run(command).then(() => { tree.reload(); }, (e: any) => setError(e.code ?? String(e)));
  const rows: { node: any; depth: number }[] = [];
  const walk = (nodes: any[], depth: number) => nodes.forEach(node => {
    if (['message', 'branch_summary', 'compaction'].includes(node.entry.type) && node.entry.message?.role !== 'toolResult') rows.push({ node, depth });
    walk(node.children ?? [], node.children?.length > 1 ? depth + 1 : depth);
  });
  if (tree.data) walk(tree.data.tree ?? [], 0);
  return (
    <Frame title={t('chat.panel.tree')} onClose={onClose} error={tree.error ?? error}>
      {!tree.data ? <Spinner /> : rows.map(({ node, depth }) => {
        const user = node.entry.message?.role === 'user';
        return (
          <Item key={node.entry.id} className={node.entry.id === tree.data.leafId ? 'is-leaf' : ''}>
            <span class="vesper-tree-indent" style={`width:${depth * 16}px`} />
            <ItemContent>
              {labeling?.id === node.entry.id ? (
                <form onSubmit={e => { e.preventDefault(); act({ type: 'label', targetId: labeling.id, label: labeling.text }); setLabeling(null); }}>
                  <Input autoFocus value={labeling.text} aria-label={t('chat.tree.label')} onInput={(e: any) => setLabeling({ ...labeling, text: e.currentTarget.value })} />
                </form>
              ) : (
                <ItemTitle>{node.label && <Badge variant="outline">{node.label}</Badge>} {entryText(node.entry)}</ItemTitle>
              )}
              <ItemDescription>{t(`chat.tree.role_${node.entry.message?.role ?? 'other'}`)}</ItemDescription>
            </ItemContent>
            <ItemActions>
              {user && <Button size="sm" variant="ghost" onClick={() => act({ type: 'fork', entryId: node.entry.id }).then(onClose)}>{t('chat.tree.fork')}</Button>}
              <Button size="sm" variant="ghost" onClick={() => act({ type: 'tree', targetId: node.entry.id })}>{t('chat.tree.go')}</Button>
              <Button size="sm" variant="ghost" icon="tag" aria-label={t('chat.tree.label')}
                onClick={() => setLabeling({ id: node.entry.id, text: node.label ?? '' })} />
            </ItemActions>
          </Item>
        );
      })}
    </Frame>
  );
}

function Resources({ chat, onClose }: Props) {
  const res = useLoad(() => chat.run({ type: 'resources' }));
  const [source, setSource] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (command: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    await chat.run({ type: 'resources', ...command }).then(res.setData, (e: any) => setError(e.code ?? String(e)));
    setBusy(false);
  };
  const byType: Record<string, any[]> = {};
  for (const r of res.data?.resources ?? []) (byType[r.type] ??= []).push(r);
  return (
    <Frame title={t('chat.panel.resources')} onClose={onClose} error={res.error ?? error}>
      {res.data?.requiresReload && (
        <Alert tone="warn" icon="refresh">
          {t('chat.resources.reload_needed')} <Button size="sm" onClick={() => chat.run({ type: 'reload' }).then(() => res.reload())}>{t('chat.resources.reload')}</Button>
        </Alert>
      )}
      <Row as="form" onSubmit={e => { e.preventDefault(); act({ package: { operation: 'install', source } }); }}>
        <Input value={source} placeholder={t('chat.resources.package_source')} onInput={(e: any) => setSource(e.currentTarget.value)} />
        <Button type="submit" disabled={busy || !source.trim()}>{t('chat.resources.install')}</Button>
      </Row>
      {(res.data?.packages ?? []).map((p: any) => {
        const src = typeof p === 'string' ? p : p.source;
        return (
          <Item key={src}>
            <ItemContent><ItemTitle>{src}</ItemTitle><ItemDescription>{t('chat.resources.package')}</ItemDescription></ItemContent>
            <ItemActions>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => act({ package: { operation: 'update', source: src } })}>{t('chat.resources.update')}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => act({ package: { operation: 'remove', source: src } })}>{t('chat.resources.remove')}</Button>
            </ItemActions>
          </Item>
        );
      })}
      {!res.data ? <Spinner /> : Object.entries(byType).map(([type, list]) => (
        <section key={type}>
          <TypographyH4>{t(`chat.resources.type_${type}`)}</TypographyH4>
          {list.map(r => (
            <Item key={r.key}>
              <ItemContent><ItemTitle>{r.path.split(/[\\/]/).pop()}</ItemTitle><ItemDescription>{r.scope} · {r.origin}</ItemDescription></ItemContent>
              <ItemActions><Switch checked={r.enabled} disabled={busy} onCheckedChange={(enabled: boolean) => act({ change: { key: r.key, enabled } })} /></ItemActions>
            </Item>
          ))}
        </section>
      ))}
    </Frame>
  );
}

function Models({ chat, onClose }: Props) {
  const cfg = useLoad(() => chat.run({ type: 'model-config' }));
  const [error, setError] = useState<string | null>(null);
  const save = (command: Record<string, unknown>) => chat.run({ type: 'model-config', ...command }).then(cfg.setData, (e: any) => setError(e.code ?? String(e)));
  const selected: string[] = cfg.data?.selected ?? [];
  // Pi 0.74 saves per-model thinking as a `model:level` entry in the same
  // favorites scope. Rebuilding checkboxes from references must preserve it.
  const withThinking = (refs: string[]) => refs.map(ref => {
    const level = cfg.data?.models?.find((m: any) => m.reference === ref)?.thinking;
    return level ? `${ref}:${level}` : ref;
  });
  const current = chat.piState?.model ? `${chat.piState.model.provider}/${chat.piState.model.id}` : '';
  return (
    <Frame title={t('chat.panel.models')} onClose={onClose} error={cfg.error ?? error}>
      <TypographyMuted>{t('chat.models.help')}</TypographyMuted>
      {!cfg.data ? <Spinner /> : cfg.data.models.map((m: any) => {
        const on = selected.includes(m.reference);
        return (
          <Item key={m.id}>
            <Checkbox checked={on} onCheckedChange={(checked: boolean) =>
              save({ patterns: withThinking(checked ? [...selected, m.reference] : selected.filter(r => r !== m.reference)) })} />
            <ItemContent><ItemTitle>{m.name} {m.reference === current && <Badge variant="green">{t('chat.models.current')}</Badge>}</ItemTitle><ItemDescription>{m.reference}</ItemDescription></ItemContent>
            <ItemActions>
              <NativeSelect value={m.thinking ?? ''} aria-label={t('chat.models.thinking')}
                title={!on && !cfg.data?.supportsPerModelThinking ? t('chat.models.enable_first') : t('chat.models.thinking')}
                disabled={!on && !cfg.data?.supportsPerModelThinking}
                onChange={(e: any) => save({ thinking: { provider: m.provider, modelId: m.modelId, level: e.currentTarget.value || null } })}>
                <option value="">{t('chat.models.thinking_default')}</option>
                {m.levels.map((l: string) => <option key={l} value={l}>{l === 'off' ? t('chat.reasoning.api_none') : t(`chat.effort.${l}`)}</option>)}
              </NativeSelect>
              {m.reference !== current && (
                <Button size="sm" variant="ghost" onClick={() => selectManualModel(chat, m.provider, m.modelId).catch((e: any) => setError(e.code ?? String(e)))}>{t('chat.models.use')}</Button>
              )}
            </ItemActions>
          </Item>
        );
      })}
    </Frame>
  );
}


function Settings({ chat, onClose }: Props) {
  const prefs = useLoad(() => chat.run({ type: 'preferences' }));
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const words = filter.trim().toLowerCase();
  const shown = (o: any) => !words || `${o.id} ${t(`pi_setting.${o.id}`)} ${o.value}`.toLowerCase().includes(words);
  return (
    <Frame title={t('chat.panel.settings')} onClose={onClose} error={prefs.error ?? error}>
      <Input type="search" value={filter} placeholder={t('chat.settings_filter')} aria-label={t('chat.settings_filter')} onInput={(e: any) => setFilter(e.currentTarget.value)} />
      {!prefs.data ? <Spinner /> : prefs.data.options.filter(shown).map((o: any) => (
        <Item key={o.id}>
          <ItemContent><ItemTitle>{t(`pi_setting.${o.id}`)}</ItemTitle></ItemContent>
          <ItemActions>
            <NativeSelect value={o.value} aria-label={t(`pi_setting.${o.id}`)}
              onChange={(e: any) => chat.run({ type: 'preferences', change: { id: o.id, value: e.currentTarget.value } }).then(prefs.setData, (err: any) => setError(err.code ?? String(err)))}>
              {o.values.map((v: string) => <option key={v} value={v}>{v}</option>)}
            </NativeSelect>
          </ItemActions>
        </Item>
      ))}
    </Frame>
  );
}

function Trust({ chat, onClose }: Props) {
  const trust = useLoad(() => chat.run({ type: 'trust' }));
  const [error, setError] = useState<string | null>(null);
  const decide = (decision: boolean | null) => chat.run({ type: 'trust', decision }).then(trust.setData, (e: any) => setError(e.code ?? String(e)));
  const d = trust.data?.decision;
  return (
    <Frame title={t('chat.panel.trust')} onClose={onClose} error={trust.error ?? error}>
      {!trust.data ? <Spinner /> : (
        <>
          <TypographyMuted>{t('chat.trust.about', { cwd: trust.data.cwd })}</TypographyMuted>
          <Badge variant={d === true ? 'green' : d === false ? 'destructive' : 'outline'}>{t(d === true ? 'chat.trust.trusted' : d === false ? 'chat.trust.untrusted' : 'chat.trust.undecided')}</Badge>
          <Row>
            <Button onClick={() => decide(true)}>{t('chat.trust.trust')}</Button>
            <Button onClick={() => decide(false)}>{t('chat.trust.distrust')}</Button>
            <Button variant="ghost" onClick={() => decide(null)}>{t('chat.trust.forget')}</Button>
          </Row>
        </>
      )}
    </Frame>
  );
}

/** Pi's sessions of the folder this chat works in (Pi keeps them per folder). */
function Resume({ chat, chatId, onClose }: Props) {
  const list = useLoad(() => api<any[]>(`/ai-chat/sessions?chat=${encodeURIComponent(chatId)}`));
  const [error, setError] = useState<string | null>(null);
  const current = chat.piState?.sessionFile;
  return (
    <Frame title={t('chat.panel.resume')} onClose={onClose} error={list.error ?? error}>
      {!list.data ? <Spinner /> : list.data.map(s => (
        <Item key={s.path} active={s.path === current}
          onClick={() => chat.run({ type: 'switch_session', sessionPath: s.path }).then(onClose, (e: any) => setError(e.code ?? String(e)))}>
          <ItemContent><ItemTitle>{s.name || t('chat.resume.unnamed')}</ItemTitle><ItemDescription>{new Date(s.modified).toLocaleString()}</ItemDescription></ItemContent>
        </Item>
      ))}
    </Frame>
  );
}

function Changelog({ onClose }: Props) {
  const log = useLoad(() => api<{ markdown: string }>('/ai-chat/changelog'));
  return <Frame title={t('chat.panel.changelog')} onClose={onClose} error={log.error}>{log.data ? <Markdown text={log.data.markdown} /> : <Spinner />}</Frame>;
}

/** Pi's SYSTEM.md for this user; Pi reads it when a session starts. */
type Loaded = { cwd: string; agentDir: string; contextFiles: string[]; systemPrompt: string | null; appendSystemPrompt: string | null };

// The instructions this chat's Pi loaded (asked to Pi, never guessed), each
// editable in place; the usual ones that do not exist yet can be created.
function SystemPrompt({ chat, onClose }: Props) {
  const loaded = useLoad(() => chat.run({ type: 'instructions' }) as Promise<Loaded>);
  const [path, setPath] = useState<string | null>(null);
  const [file, setFile] = useState<{ text: string; exists: boolean } | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  type SaveAction = 'created' | 'updated' | 'deleted' | 'unchanged';
  const [saveAction, setSaveAction] = useState<SaveAction | null>(null);
  const [saving, setSaving] = useState(false);
  const latestRead = useRef(0);
  const join = (dir: string, name: string) => dir + (dir.includes('\\') ? '\\' : '/') + name;
  const failed = (e: any) => setError(e?.detail ? e.code + ': ' + e.detail : e?.code ?? String(e));

  const pick = (next: string) => {
    if (next === path || saving) return;
    const readId = ++latestRead.current;
    setPath(next); setFile(null); setText(null); setSaveAction(null); setError(null);
    api<{ text: string; exists: boolean }>('/ai-chat/instructions-file?path=' + encodeURIComponent(next))
      .then(result => { if (readId === latestRead.current) setFile(result); },
            e => { if (readId === latestRead.current) failed(e); });
  };

  // The default file is Pi's SYSTEM.md. Selecting it should not require
  // a second click once the instructions response arrives.
  useEffect(() => {
    if (loaded.data && !path) pick(loaded.data.systemPrompt || join(loaded.data.agentDir, 'SYSTEM.md'));
  }, [loaded.data]);

  const save = () => {
    if (!path || text === null || text === file?.text || saving) return;
    setSaving(true); setError(null); setSaveAction(null);
    api<{ path: string; text: string; exists: boolean; action: SaveAction }>(
      '/ai-chat/instructions-file', { path, text }, 'PUT',
    ).then(result => {
      setFile({ text: result.text, exists: result.exists });
      setText(null);
      setSaveAction(result.action);
      void loaded.reload();
    }, failed).finally(() => setSaving(false));
  };

  const l = loaded.data;
  const rows: { path: string; kind: string; exists: boolean }[] = l ? [
    ...l.contextFiles.map(p => ({ path: p, kind: 'context', exists: true })),
    ...(l.systemPrompt ? [{ path: l.systemPrompt, kind: 'system', exists: true }] : []),
    ...(l.appendSystemPrompt ? [{ path: l.appendSystemPrompt, kind: 'append', exists: true }] : []),
  ] : [];
  if (l) {
    for (const [dir, name, kind] of [[l.cwd, 'AGENTS.md', 'context'], [l.agentDir, 'AGENTS.md', 'context'], [l.agentDir, 'SYSTEM.md', 'system'], [l.agentDir, 'APPEND_SYSTEM.md', 'append']]) {
      const p = join(dir, name);
      if (!rows.some(r => r.path === p || (kind !== 'context' && r.kind === kind))) rows.push({ path: p, kind, exists: false });
    }
  }
  const labelOf = (r: { path: string; kind: string }) =>
    t('chat.system.item_' + (r.kind === 'context'
      ? (l && r.path.startsWith(l.agentDir) ? 'context_pi' : 'context_project')
      : r.kind));
  const selected = rows.find(r => r.path === path);
  const dirty = file !== null && text !== null && text !== file.text;

  return (
    <Frame title={t('chat.panel.system')} onClose={onClose} error={loaded.error}
      className="vesper-instructions-dialog" bodyClassName="vesper-instructions-body">
      <p class="vesper-instructions-intro">{t('chat.system.help_compact')}</p>
      {!l ? <Spinner /> : (
        <div class="vesper-instructions-layout">
          <nav class="vesper-instructions-files" aria-label={t('chat.system.files')}>
            <div class="vesper-instructions-list-heading">{t('chat.system.files')}</div>
            <div class="vesper-instructions-list">
              {rows.map(r => {
                const isSelected = r.path === path;
                const exists = isSelected && file ? file.exists : r.exists;
                return (
                  <button key={r.path} type="button"
                    class={'vesper-instructions-file' + (isSelected ? ' is-active' : '')}
                    aria-pressed={isSelected} disabled={saving}
                    title={r.path} onClick={() => pick(r.path)}>
                    <span class="vesper-instructions-file-main">
                      <span class="vesper-instructions-file-name">{labelOf(r)}</span>
                      {!exists && <span class="vesper-instructions-new">{t('chat.system.create')}</span>}
                    </span>
                    <span class="vesper-instructions-file-path">{r.path}</span>
                  </button>
                );
              })}
            </div>
          </nav>
          <section class="vesper-instructions-editor" aria-label={t('chat.system.editor')}>
            {path && file ? (
              <>
                <div class="vesper-instructions-editor-top">
                  <div class="vesper-instructions-heading">
                    <h4>{selected ? labelOf(selected) : t('chat.system.item_system')}</h4>
                    <span class="vesper-instructions-path" title={path}>{path}</span>
                  </div>
                  <span class={'vesper-instructions-state' + (file.exists ? '' : ' is-new')}>
                    {t(file.exists ? 'chat.system.file_exists_short' : 'chat.system.file_missing_short')}
                  </span>
                </div>
                <Textarea rows={13} className="vesper-instructions-textarea"
                  value={text ?? file.text} aria-label={path}
                  onInput={(e: any) => { setText(e.currentTarget.value); setSaveAction(null); setError(null); }} />
                <div class="vesper-instructions-editor-footnote">{t('chat.system.empty_removes')}</div>
                <div class="vesper-instructions-actions">
                  <div class="vesper-instructions-feedback" role="status" aria-live="polite">
                    {saveAction ? (
                      <span class="vesper-instructions-confirmation" title={t('chat.system.reload_queued')}>
                        <Icon name="check" size={15} />
                        {t('chat.system.result_' + saveAction)}
                      </span>
                    ) : saving ? t('chat.system.saving_hint')
                      : dirty ? t('chat.system.unsaved') : null}
                  </div>
                  <Button variant="primary" disabled={!dirty || saving} onClick={save}>
                    {t(saving ? 'chat.system.saving' : 'chat.system.save')}
                  </Button>
                </div>
                {error && <div class="vesper-instructions-error" role="alert">
                  <Icon name="alert-circle" size={16} /> {t('chat.system.save_error')}: {errorText(error)}
                </div>}
              </>
            ) : (
              <div class="vesper-instructions-placeholder">
                {error ? <div class="vesper-instructions-error" role="alert">{errorText(error)}</div>
                  : path ? <Spinner /> : t('chat.system.choose')}
              </div>
            )}
          </section>
        </div>
      )}
    </Frame>
  );
}

const KEYS: [string[], string][] = [
  [['Enter'], 'chat.keys.send'], [['Shift', 'Enter'], 'chat.keys.newline'], [['/'], 'chat.keys.commands'],
  [['Tab'], 'chat.keys.complete'], [['↑', '↓'], 'chat.keys.pick'], [['Esc'], 'chat.keys.stop'],
  [['Alt', 'Enter'], 'chat.keys.follow_up'], [['↑'], 'chat.keys.history'], [['Ctrl', 'G'], 'chat.keys.editor'],
  [['Ctrl', 'T'], 'chat.keys.thinking'], [['Ctrl', 'O'], 'chat.keys.tools'], [['!'], 'chat.keys.bash'], [['!!'], 'chat.keys.bash_outside'],
];

function Hotkeys({ onClose }: Props) {
  return (
    <Frame title={t('chat.panel.hotkeys')} onClose={onClose}>
      {KEYS.map(([keys, label]) => (
        <Item key={label}><ItemContent><ItemTitle>{t(label)}</ItemTitle></ItemContent><ItemActions>{keys.map(k => <Kbd key={k}>{k}</Kbd>)}</ItemActions></Item>
      ))}
    </Frame>
  );
}

export function ChatPanel({ panel, onModelsChanged, ...props }: Props & { panel: Panel; onModelsChanged: () => void }) {
  switch (panel) {
    case 'stats': return <Stats {...props} />;
    case 'tree': return <Tree {...props} />;
    case 'resources': return <Resources {...props} />;
    case 'models': return <Models {...props} />;
    case 'settings': return <Settings {...props} />;
    case 'trust': return <Trust {...props} />;
    case 'resume': return <Resume {...props} />;
    case 'changelog': return <Changelog {...props} />;
    case 'hotkeys': return <Hotkeys {...props} />;
    case 'system': return <SystemPrompt {...props} />;
    case 'providers': return <ProvidersPanel chat={props.chat} onClose={props.onClose} onChanged={onModelsChanged} />;
  }
}
