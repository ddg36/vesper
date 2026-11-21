// The editor side of Code: the open files as tabs, the file in the code
// editor (right-click: line actions and questions for Pi), a status bar
// with where the caret is, the syntax check and the file's changes.
import { useMemo, useRef, useState } from 'preact/hooks';
import { CssFileInspector } from '/ui/components/demo_uistudio/css-inspector/CssFileInspector.tsx';
import type { CssRuntimeSnapshot } from '/ui/components/demo_uistudio/css-inspector/runtime.ts';
import { JsFileInspector } from '/ui/components/demo_uistudio/js-inspector/JsFileInspector.tsx';
import { Alert } from '/ui/components/basics/alert/Alert.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { applyChange, CodeEditor, langOf, lineOps } from '/ui/components/basics/code-editor/CodeEditor.tsx';
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '/ui/components/basics/context-menu/ContextMenu.tsx';
import { DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { TypographyInlineCode, TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { type Ask, type CodeState, openInVscode } from '../../scripts/code';
import { toEdits } from '../../../../shared/edits.ts';

const ASKS: Ask[] = ['explain', 'improve', 'bugs', 'variant', 'demo', 'mockup'];

export function EditorPane({ s, wrap, onWrap, runtimeCss }: { s: CodeState; wrap: boolean; onWrap: () => void; runtimeCss?: CssRuntimeSnapshot | null }) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [at, setAt] = useState({ line: 1, col: 1 });
  const [words, setWords] = useState('');
  const [kind, setKind] = useState<Ask>('custom');
  // A single editor surface: source code or the shared Hand-made inspector.
  // UI Studio's Blueprint state remains the source of truth in either mode.
  const [display, setDisplay] = useState<'source' | 'inspector'>('source');
  const send = () => { if (!words.trim()) return; const { code, where } = selection(); s.askPi(kind, code, where, words.trim()); setWords(''); };
  const tab = s.tab;
  if (!tab) return null;
  const inspectorKind = /\.css$/i.test(tab.file) ? 'css' : /\.(?:js|mjs|cjs|jsx|ts|tsx)$/i.test(tab.file) ? 'js' : null;
  const inspecting = Boolean(inspectorKind && display === 'inspector');
  // Prefer unsaved Blueprint text over the file currently on disk.
  const readWorkspaceSource = useMemo(() => (file: string): Promise<string> => {
    const edited = s.tabs.find(t => t.file === file);
    return edited ? Promise.resolve(edited.text) : s.read(file);
  }, [s.tabs]);
  const askInspector = (message: string, selected?: { line: number; code: string }) => {
    // Keep Workspace's Blueprint → Pi flow, sending the selected rule/event
    // instead of the entire file when the inspector knows its location.
    const root = s.root.trim().replace(/\\/g, '/').replace(/\/$/, '');
    const location = root ? root + '/' + tab.file : tab.file;
    const excerpt = selected?.code ?? tab.text;
    const where = selected ? 'line ' + selected.line : 'file ' + tab.file;
    void s.askPi('custom', excerpt, where,
      'UI Studio / Workspace / Code\nExact source: ' + location + (selected ? ':' + selected.line : '') + '\n' + message);
  };
  const check = s.checks[tab.file];
  const lang = langOf(tab.file);
  const mine = toEdits(tab.file, tab.original, tab.text).length;
  const change = (text: string) => s.setText(tab.file, text);
  const op = (fn: (v: string, a: number, b: number) => ReturnType<typeof lineOps.indent> | null) => () => {
    const el = area.current;
    if (el) applyChange(el, fn(el.value, el.selectionStart, el.selectionEnd), change);
  };
  const selection = () => {
    const el = area.current;
    if (!el || el.selectionStart === el.selectionEnd) return { code: tab.text, where: '' };
    const [from, to] = lineOps.lineSpan(el.value, el.selectionStart, el.selectionEnd);
    const a = lineOps.position(el.value, from).line, b = lineOps.position(el.value, to).line;
    return { code: el.value.slice(from, to), where: t('studio.k.lines', { a, b }) };
  };
  const copy = async (cut: boolean) => {
    const el = area.current;
    if (!el || el.selectionStart === el.selectionEnd) return;
    await navigator.clipboard?.writeText(el.value.slice(el.selectionStart, el.selectionEnd));
    if (cut) applyChange(el, { from: el.selectionStart, to: el.selectionEnd, text: '', start: el.selectionStart, end: el.selectionStart }, change);
  };
  const paste = async () => {
    const el = area.current;
    const text = await navigator.clipboard?.readText?.().catch(() => '');
    if (el && text) applyChange(el, { from: el.selectionStart, to: el.selectionEnd, text, start: el.selectionStart + text.length, end: el.selectionStart + text.length }, change);
  };

  return (
    <Stack gap={0} w="fill" h="fill" className="vesper-code-editor-pane">
      <Row gap={1} className="vesper-code-tabs">
        <Row scroll w="fill">
          <Tabs value={s.active ?? ''} onValueChange={s.setActive}>
            <TabsList>
              {s.tabs.map(x => (
                <TabsTrigger key={x.file} value={x.file}>
                  <span title={x.file}>{x.text !== x.original ? '● ' : ''}{x.file.slice(x.file.lastIndexOf('/') + 1)}</span>
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </Row>
        {inspectorKind && <ToggleGroup className="is-compact vesper-code-file-view" value={display}
          onValueChange={(v: 'source' | 'inspector' | null) => v && setDisplay(v)}>
          <ToggleGroupItem value="source" icon="code" title="Source code" />
          <ToggleGroupItem value="inspector" icon={inspectorKind === 'css' ? 'palette' : 'workflow'} title={inspectorKind === 'css' ? 'Visual CSS inspector' : 'JavaScript behavior inspector'} />
        </ToggleGroup>}
        <Button iconOnly size="sm" variant="ghost" icon="close" title={t(tab.text !== tab.original ? 'studio.k.close_changed' : 'studio.k.close')} onClick={() => s.close(tab.file)} />
      </Row>
      {tab.conflict && (
        <Alert tone="err" icon="warning">
          <Stack gap={1}>
            <span>{t('studio.k.conflict', { file: tab.file })}</span>
            <TypographyInlineCode>{tab.conflict}</TypographyInlineCode>
            <Row gap={2} wrap>
              <Button size="sm" onClick={() => s.dropConflict(tab.file)}>{t('studio.k.drop_conflict')}</Button>
            </Row>
          </Stack>
        </Alert>
      )}
      <Stack gap={0} w="fill" h="fill" overflow="clip">
        {inspecting ? (inspectorKind === 'css' ?
          <CssFileInspector key={tab.file} source={tab.text} path={tab.file} runtime={runtimeCss} workspaceRoot={s.root}
            onEdit={next => s.setText(tab.file, next)} onAsk={askInspector} />
          : <JsFileInspector key={tab.file} source={tab.text} path={tab.file}
              sourceKind="workspace" workspaceRoot={s.root} readSource={readWorkspaceSource} onAsk={askInspector} />)
          : <ContextMenu>
          <ContextMenuTrigger>
            <CodeEditor key={tab.file} value={tab.text} onChange={change} onSave={() => (s.exists ? s.check() : s.setNotice({ ok: true, message: t('studio.k.autosaved') }))} lang={lang} wrap={wrap} textRef={area} label={tab.file}
              error={check && !check.ok && check.line ? { line: check.line, message: check.message } : null}
              jump={s.jump} onCursor={setAt} />
          </ContextMenuTrigger>
          <ContextMenuContent>
            <DropdownMenuItem icon="copy" onClick={() => copy(false)}>{t('studio.k.m.copy')}<DropdownMenuShortcut>Ctrl+C</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuItem icon="clipboard" onClick={() => copy(true)}>{t('studio.k.m.cut')}<DropdownMenuShortcut>Ctrl+X</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuItem icon="paperclip" onClick={paste}>{t('studio.k.m.paste')}<DropdownMenuShortcut>Ctrl+V</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem icon="duplicateTab" onClick={op(lineOps.duplicateLines)}>{t('studio.k.m.duplicate')}<DropdownMenuShortcut>Ctrl+Shift+D</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuItem icon="trash" onClick={op(lineOps.deleteLines)}>{t('studio.k.m.delete')}<DropdownMenuShortcut>Ctrl+Shift+K</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuItem icon="arrowUp" onClick={op((v, a, b) => lineOps.moveLines(v, a, b, -1))}>{t('studio.k.m.up')}<DropdownMenuShortcut>Alt+↑</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuItem icon="arrowDown" onClick={op((v, a, b) => lineOps.moveLines(v, a, b, 1))}>{t('studio.k.m.down')}<DropdownMenuShortcut>Alt+↓</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuItem icon="code" onClick={op((v, a, b) => lineOps.toggleComment(v, a, b, lang))}>{t('studio.k.m.comment')}<DropdownMenuShortcut>Ctrl+/</DropdownMenuShortcut></DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('studio.k.m.ask')}</DropdownMenuLabel>
            {ASKS.map(ask => (
              <DropdownMenuItem key={ask} icon={ask === 'variant' ? 'layers' : ask === 'demo' || ask === 'mockup' ? 'sparkles' : 'bot'}
                onClick={() => { const { code, where } = selection(); s.askPi(ask, code, where); }}>{t(`studio.k.ask.${ask}`)}</DropdownMenuItem>
            ))}
          </ContextMenuContent>
        </ContextMenu>}
      </Stack>
      {!inspecting && <Row gap={1} className="vesper-code-ask">
        <Stack w="fill" minW={80}><Input value={words} placeholder={t('studio.k.ask_ph')} aria-label={t('studio.k.ask_ph')} onInput={(ev: Event) => setWords((ev.currentTarget as HTMLInputElement).value)}
          onKeyDown={(ev: KeyboardEvent) => ev.key === 'Enter' && send()} /></Stack>
        <ToggleGroup value={kind} onValueChange={(k: Ask | null) => k && setKind(k)}>
          <ToggleGroupItem value="custom" icon="bot" title={t('studio.k.ask.custom')} />
          <ToggleGroupItem value="variant" icon="layers" title={t('studio.k.ask.variant')} />
          <ToggleGroupItem value="mockup" icon="sparkles" title={t('studio.k.ask.mockup')} />
        </ToggleGroup>
        <Button iconOnly size="sm" variant="primary" icon="send" title={t('studio.k.ask_send')} disabled={!words.trim()} onClick={send} />
      </Row>}
      <Row gap={2} scroll className="vesper-code-status">
        <TypographyInlineCode>{tab.file}</TypographyInlineCode>
        <TypographyMuted>{t('studio.k.at', { line: at.line, col: at.col })}</TypographyMuted>
        <Badge variant="outline">{lang}</Badge>
        {check && (check.ok
          ? <Badge variant="green">{t('studio.k.syntax_ok')}</Badge>
          : (
            <Button size="sm" variant="ghost" icon="warning" title={check.message} onClick={() => check.line && s.open(tab.file, { line: check.line, col: check.column })}>
              {check.line ? t('studio.k.syntax_at', { line: check.line }) : ''} {check.message}
            </Button>
          ))}
        {mine > 0 && <Badge>{t('studio.k.file_edits', { n: mine })}</Badge>}
        <Spacer />
        {tab.text !== tab.original && <Button size="sm" variant="ghost" icon="undo" onClick={() => s.revertFile(tab.file)}>{t('studio.k.revert_file')}</Button>}
        <Toggle size="sm" variant="outline" pressed={wrap} onPressedChange={onWrap}>{t('studio.k.wrap')}</Toggle>
        <Button size="sm" variant="ghost" icon="externalLink" onClick={() => openInVscode([{ file: tab.file, line: at.line, col: at.col }]).catch(err => s.setNotice({ ok: false, message: String(err.message ?? err) }))}>{t('studio.k.vscode')}</Button>
      </Row>
    </Stack>
  );
}
