// The Canvas panel (visual phase, docs/ideas.md § Canvas): what the person
// and the agent build together beside the same chat. It only draws what it
// is given and says what the person did; the chat wires it later.
// Surfaces: the files (code, preview, the rail of suggestions and notes, the
// console, the timeline), the variants, the Board, and UI Studio's
// Constructor and Drawing — the canvas is a UI Studio pane inside the chat.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { CodeEditor } from '/ui/components/basics/code-editor/CodeEditor.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import { Tabs, TabsList, TabsTrigger } from '/ui/components/basics/tabs/Tabs.tsx';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { t } from '../../../../i18n';
import { Constructor } from '../../../../shared/constructor/Constructor.tsx';
import { Drawing } from '../../../../shared/Drawing.tsx';
import { CssFileInspector } from '/ui/components/demo_uistudio/css-inspector/CssFileInspector.tsx';
import { JsFileInspector } from '/ui/components/demo_uistudio/js-inspector/JsFileInspector.tsx';
import { boardOf } from '../../scripts/canvas/board';
import { previewDoc, runnable } from '../../scripts/canvas/canvas';
import { type CanvasFile, compose, drawn, elementLines, extOf, type Kind, kindOf, langOfFile, type Lines, linesLabel, linesOf, nameOf } from '../../scripts/canvas/files';
import type { Proposal } from '../../scripts/canvas/suggest';
import { AskBar, type Instruction, type Prompt } from './AskBar';
import { Board } from './Board';
import { CsvView, DiagramView, DocView, GalleryView, SlidesView } from './Kinds';
import { type ConsoleLine, openWindow, PagePreview, type Picked, type Shot, toPng, type Width } from './Preview';
import { type Note, Rail } from './Rail';
import { Timeline, type Version } from './Timeline';
import { type Variant, Variants } from './Variants';
import './canvas.css';

export type { Instruction, Prompt } from './AskBar';
export type { ConsoleLine, Picked } from './Preview';
export type { Note } from './Rail';
export type { Version } from './Timeline';
export type { Variant } from './Variants';
export type { Proposal } from '../../scripts/canvas/suggest';

/** What the agent points at (the `canvas` tool's `focus`). */
export interface Focus { path: string; lines: Lines; note?: string }
/** Lines the agent is editing right now. */
export interface Busy { path: string; lines: Lines; label?: string }
/** A question the agent asks with buttons (Pi's own dialogs, drawn here). */
export interface Question { text: string; options: string[] }
export type Surface = 'files' | 'variants' | 'board' | 'constructor' | 'drawing';
/** What the model asks the panel through its `canvas` tool; answered with `onReply`. */
export interface CanvasRequest { id: string; action: 'look' | 'console' | 'pick'; width?: number; text?: string }

/** Reusable chat-composer bridge: the Canvas owns selection and screenshot
 * capture; the normal chat composer owns prompts, mode and Send. */
export interface CanvasComposerContext {
  path: string; kind: Kind; lines: Lines | null; pick: Picked | null; sketchCount: number; readOnly: boolean;
  send: (message: string, mode: 'edit' | 'suggest' | 'variants', think: boolean, locked: boolean) => void;
  clearSelection: () => void;
  select: () => void;
  draw: () => void;
}

type View = 'preview' | 'code' | 'split';
type RailTab = 'suggestions' | 'notes';

const WIDTHS: Width[] = ['fill', 375, 768, 1366];
const SURFACES: Surface[] = ['files', 'variants', 'board', 'constructor', 'drawing'];
const SURFACE_ICON: Record<Surface, string> = { files: 'file', variants: 'copy', board: 'frame', constructor: 'puzzle', drawing: 'pencil' };
const KIND_ICON: Record<Kind, string> = {
  html: 'fileHtml', css: 'fileCss', js: 'fileJs', md: 'file-text', slides: 'layers', csv: 'grid', mmd: 'link', svg: 'image', json: 'braces', image: 'camera', code: 'code',
};
// A brief rides along with every message while its canvas is in focus: a cap keeps small models' context free.
const MAX_BRIEF = 400;

function ConsoleDrawer({ lines, onClear, onFix }: { lines: ConsoleLine[]; onClear: () => void; onFix?: (errors: number) => void }) {
  const errors = lines.filter(l => l.level === 'error').length;
  return (
    <div class="vesper-canvas-console">
      <Row gap={1}>
        <Icon name="terminal" size={13} />
        <span>{t('canvas.console')}</span>
        <Spacer />
        {errors > 0 && onFix && <Button size="sm" variant="outline" icon="wand" className="vesper-canvas-fix" onClick={() => onFix(errors)}>{t('canvas.fix_errors', { count: errors })}</Button>}
        <Button size="sm" variant="ghost" onClick={onClear}>{t('canvas.clear')}</Button>
      </Row>
      <div class="vesper-canvas-console-lines">
        {lines.length ? lines.map((l, i) => <div key={i} class={`is-${l.level}`}>{l.text}</div>) : <span class="vesper-canvas-muted">{t('canvas.console_empty')}</span>}
      </div>
    </div>
  );
}

export function CanvasView({
  title, files, focus = null, busy = null, proposal = null, proposals, notes = [], variants = [], versions = [], question = null, askPick = null,
  brief = '', prompts = [], activity = null, critiquing = false, output = [], showVersion, request = null,
  onInstruct, onReply, onClose, onEdit, onTake, onLeave, onTakeAll, onLeaveAll, onApplyNote, onIgnoreNote, onCritique,
  onKeepVariant, onRestore, onCheckpoint, onAnswer, onPicked, onBrief, onRun, onMaximize, onSendToNote, onSeen, onCanvases, onViewVersion, onFixErrors, maximized = false, wish = [], onWish,
  composerDocked = false, onComposerContext, onComposerDraft,
}: {
  /** Canvas mode: the file and lines the person looks at (told to the model with the next prompt). */
  onSeen?: (seen: { file: string | null; lines: Lines | null; errors: number }) => void;
  /** When docked in Chat, use its existing composer instead of a duplicate AskBar. */
  composerDocked?: boolean;
  onComposerContext?: (context: CanvasComposerContext | null) => void;
  /** Prefill the existing chat input when an inspector asks about a rule/event. */
  onComposerDraft?: (text: string) => void;
  /** Canvas mode: the chat's other canvases. */
  onCanvases?: () => void;
  /** A version opened in the timeline: its files may still have to load. */
  onViewVersion?: (id: string) => void;
  /** The console has errors: ask the model to fix them. */
  onFixErrors?: (count: number) => void;
  /** The panel fills the chat (onMaximize toggles it). */
  maximized?: boolean;
  /** Files the person keeps taking back from the model: add a line to the brief? */
  wish?: string[];
  onWish?: (add: boolean) => void;
  title: string;
  files: CanvasFile[];
  focus?: Focus | null;
  busy?: Busy | null;
  /** Suggest mode: the agent's proposal for one file, waiting for the person. */
  proposal?: Proposal | null;
  /** The same for several files (the live canvas). */
  proposals?: Proposal[];
  notes?: Note[];
  variants?: Variant[];
  versions?: Version[];
  question?: Question | null;
  /** The agent asks the person to point at something (the `pick` action). */
  askPick?: string | null;
  brief?: string;
  prompts?: Prompt[];
  /** What the agent just did in the canvas ("looked at the preview at 375 px"). */
  activity?: string | null;
  critiquing?: boolean;
  /** A run's output, for the console. */
  output?: ConsoleLine[];
  /** The chat's time machine: show the canvas as it was (null = now). */
  showVersion?: string | null;
  /** The model's request (look, console, pick). */
  request?: CanvasRequest | null;
  onInstruct?: (instruction: Instruction) => void;
  onReply?: (id: string, reply: object) => void;
  onClose?: () => void;
  onEdit?: (path: string, text: string) => void;
  onTake?: (path: string, index: number) => void;
  onLeave?: (path: string, index: number, reason: string) => void;
  onTakeAll?: (path: string) => void;
  onLeaveAll?: (path: string) => void;
  onApplyNote?: (note: Note) => void;
  onIgnoreNote?: (note: Note) => void;
  onCritique?: () => void;
  onKeepVariant?: (variant: Variant) => void;
  onRestore?: (version: Version) => void;
  onCheckpoint?: (label: string) => void;
  onAnswer?: (option: string) => void;
  onPicked?: (picked: Picked) => void;
  onBrief?: (brief: string) => void;
  onRun?: (path: string) => void;
  onMaximize?: () => void;
  onSendToNote?: (path: string) => void;
}) {
  const [surface, setSurface] = useState<Surface>('files');
  const [viewing, setViewing] = useState<string | null>(null);
  const [timeline, setTimeline] = useState(false);
  useEffect(() => {
    if (showVersion === undefined) return;
    setViewing(showVersion);
    if (showVersion) { setTimeline(true); setSurface('files'); }
  }, [showVersion]);
  const version = versions.find(v => v.id === viewing) ?? null;
  useEffect(() => { if (viewing) onViewVersion?.(viewing); }, [viewing]);
  // A saved version is never empty: no files yet = still loading, so the panel keeps today's meanwhile.
  const shown = version?.files.length ? version.files : files;
  const page = useMemo(() => compose(shown), [shown]);
  // Only the Canvas's supplied files may be inspected; no external reads.
  const readCanvasSource = useMemo(() => (path: string): Promise<string> => {
    const hit = shown.find(entry => entry.path === path);
    return hit ? Promise.resolve(hit.text) : Promise.reject(new Error('Canvas file not found: ' + path));
  }, [shown]);
  const [active, setActive] = useState(() => focus?.path ?? shown.find(f => kindOf(f.path) === 'html')?.path ?? shown[0]?.path);
  const file = shown.find(f => f.path === active) ?? shown[0];
  const kind = kindOf(file.path);
  const doc = page ? previewDoc('html', page) : kind === 'svg' ? previewDoc('svg', file.text) : null;
  const hasPreview = Boolean(doc) || drawn(kind) || kind === 'css' || kind === 'js';
  // Preview first: a split of code and preview starts unreadably small in a dock.
  const [view, setView] = useState<View>(hasPreview ? 'preview' : 'code');
  // CSS/JS have their own compact visual inspector; the running HTML page is
  // available as a secondary view, not a permanent second pane.
  const [sourcePage, setSourcePage] = useState(false);
  const shownView: View = kind === 'image' ? 'preview' : hasPreview ? view : 'code';
  const [width, setWidth] = useState<Width>('fill');
  const [anchor, setAnchor] = useState<Lines | null>(null);
  const [hover, setHover] = useState<Lines | null>(null);
  const [pick, setPick] = useState<Picked | null>(null);
  const [picking, setPicking] = useState(false);
  const [drawing, setDrawing] = useState(false);
  const [panning, setPanning] = useState(false);
  const [sketch, setSketch] = useState<number[][]>([]);
  const [ink, setInk] = useState<number[][]>([]);
  const [inking, setInking] = useState(false);
  const [attachment, setAttachment] = useState<string | null>(null);
  const [edited, setEdited] = useState<string[]>([]);
  const [rail, setRail] = useState<RailTab | null>(proposal ? 'suggestions' : null);
  const [consoleOpen, setConsoleOpen] = useState(false);
  // A run's output opens the console (a script canvas has no page, so this is its only view).
  useEffect(() => { if (output.length) setConsoleOpen(true); }, [output]);
  const [logs, setLogs] = useState<ConsoleLine[]>([]);
  const [briefOpen, setBriefOpen] = useState(false);
  const [briefDraft, setBriefDraft] = useState(brief);
  const [more, setMore] = useState(false);
  const [prefill, setPrefill] = useState<{ text: string; n: number } | null>(null);
  const [pointed, setPointed] = useState(focus);
  const [shoot, setShoot] = useState<{ n: number; annotate: boolean } | null>(null);
  // What the next picture is for: the model's look, or an instruction going out with the person's strokes.
  const shotFor = useRef<{ look: string } | { send: Instruction } | null>(null);
  const code = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => setPointed(focus), [focus]);
  useEffect(() => { if (askPick) { setSurface('files'); setPicking(true); } }, [askPick]);
  const waitingFor = (path: string) => (proposals ?? (proposal ? [proposal] : [])).find(p => p.path === path) ?? null;
  const proposalNow = waitingFor(active ?? '');
  useEffect(() => {
    if (proposalNow) setRail('suggestions');
    else setRail(r => (r === 'suggestions' ? null : r));
  }, [proposalNow?.path, proposalNow?.text]);
  useEffect(() => setLogs([]), [doc]);
  useEffect(() => setBriefDraft(brief), [brief]);

  const html = shown.find(f => kindOf(f.path) === 'html');
  const focused = pointed && pointed.path === file.path ? pointed : null;
  const busyHere = busy && busy.path === file.path ? busy : null;
  const jump = useMemo(() => (focused ? { line: focused.lines.from } : null), [focused, file.path]);
  const proposalHere = waitingFor(file.path);
  const notesHere = notes.filter(n => n.path === file.path);
  const lines = [...logs, ...output];
  const errors = lines.filter(l => l.level === 'error').length;
  const board = useMemo(() => boardOf(
    page ? { title, doc: previewDoc('html', page) } : null,
    variants.map(v => { const p = compose(v.files); return { id: v.id, label: v.label, note: v.note, doc: p ? previewDoc('html', p) : '' }; }),
    notes.map(n => ({ id: n.id, text: n.text, by: n.by })),
    shown.filter(f => kindOf(f.path) === 'image').map(f => ({ title: nameOf(f.path), url: f.text })),
  ), [page, variants, notes, shown, title]);

  useEffect(() => onSeen?.({ file: active ?? null, lines: anchor ?? null, errors }), [active, anchor, errors]);

  const choose = (path: string) => {
    setActive(path);
    setSourcePage(false);
    setPicking(false);
    setAnchor(null);
    setHover(null);
  };
  // A new selection points the instruction at its lines; a plain click keeps
  // what was chosen (the person may be reading while they type).
  const selected = () => {
    const el = code.current;
    if (el && el.selectionEnd > el.selectionStart) {
      setAnchor(linesOf(file.text, el.selectionStart, el.selectionEnd));
      setPick(null);
    }
  };
  const picked = (p: Picked) => {
    setPicking(false);
    if (!html) return;
    const lines = elementLines(html.text, p.line, p.tag);
    setPick(p);
    setActive(html.path);
    setAnchor(lines);
    if (askPick) onPicked?.(p);
    if (request?.action === 'pick') onReply?.(request.id, { picked: p, path: html.path, lines });
  };
  const deliver = (instruction: Instruction) => {
    onInstruct?.(instruction);
    setAnchor(null);
    setPick(null);
    setSketch([]);
    setDrawing(false);
    setInk([]);
    setInking(false);
    setAttachment(null);
    setEdited([]);
  };
  // Strokes over the page go out as a picture of it with them drawn on; a sketch as a PNG.
  const send = (instruction: Instruction) => {
    if (instruction.sketch?.length && page && surface === 'files') {
      shotFor.current = { send: instruction };
      setShoot({ n: Date.now(), annotate: true });
    } else if (instruction.attachment) {
      toPng(instruction.attachment).then(image => deliver({ ...instruction, image }), () => deliver(instruction));
    } else deliver(instruction);
  };
  // Keep the current send closure without triggering a parent/child rerender loop.
  // It preserves Canvas' screenshot/annotation pipeline when sending from Chat.
  const sendCurrent = useRef(send);
  sendCurrent.current = send;
  useEffect(() => {
    if (!composerDocked || !onComposerContext) return;
    onComposerContext({
      path: file.path, kind, lines: anchor, pick, sketchCount: sketch.length, readOnly: Boolean(version),
      send: (message, mode, think, locked) => sendCurrent.current({
        path: file.path, lines: anchor, message, mode, think, locked: Boolean(anchor) && locked,
        pick, sketch: sketch.length ? sketch : null, attachment, edited,
      }),
      clearSelection: () => { setAnchor(null); setPick(null); },
      select: () => { setSurface('files'); setView('preview'); setPicking(true); setPanning(false); setDrawing(false); },
      draw: () => { setSurface('files'); setView('preview'); setDrawing(true); setPicking(false); setPanning(false); },
    });
  }, [composerDocked, onComposerContext, file.path, kind, anchor?.from, anchor?.to, pick?.line, pick?.tag, pick?.text, sketch.length, attachment, edited.join('|'), Boolean(version)]);
  const shot = (s: Shot) => {
    const why = shotFor.current;
    shotFor.current = null;
    if (why && 'look' in why) onReply?.(why.look, s.image ? { image: s.image, width: s.width } : { error: s.error });
    else if (why && 'send' in why) deliver({ ...why.send, image: s.image ?? null });
  };
  // The model's requests: a picture at a width, the console, the person's pick.
  useEffect(() => {
    if (!request) return;
    if (request.action === 'console') { onReply?.(request.id, { lines }); return; }
    setSurface('files');
    setRail(null);
    setView(v => (v === 'code' ? 'split' : v));
    if (request.action === 'pick') { setPicking(true); return; }
    if (!page) { onReply?.(request.id, { error: 'Only a page (HTML) can be looked at for now.' }); return; }
    setWidth(WIDTHS.includes(request.width as Width) ? (request.width as Width) : 'fill');
    shotFor.current = { look: request.id };
    // The frame takes its new width first.
    const later = setTimeout(() => setShoot({ n: Date.now(), annotate: false }), 450);
    return () => clearTimeout(later);
  }, [request?.id]);
  const asking = askPick ?? (request?.action === 'pick' ? request.text || t('canvas.pick_default') : null);
  const edit = (text: string) => {
    onEdit?.(file.path, text);
    setEdited(e => (e.includes(file.path) ? e : [...e, file.path]));
  };
  const askInspector = (text: string) => {
    if (composerDocked && onComposerDraft) onComposerDraft(text);
    else setPrefill({ text, n: Date.now() });
  };
  const applyNote = (note: Note) => {
    send({ path: note.path, lines: note.lines, message: note.text, mode: 'edit', locked: true });
    onApplyNote?.(note);
  };
  // "Make it real": the Drawing's sheet goes with the instruction as an image.
  const makeReal = () => {
    const svg = document.querySelector('.vesper-canvas-studio .vesper-drawing-stage');
    if (svg) setAttachment(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`);
    setPrefill({ text: t('canvas.make_real_ask'), n: Date.now() });
  };

  const preview = (
    <Stack gap={2} grow minH={0} minW={0} className="vesper-canvas-view">
      {kind === 'css' && !sourcePage
        ? <CssFileInspector key={file.path} source={file.text} path={file.path}
            onEdit={onEdit && !version ? edit : undefined} onAsk={askInspector}
            onOpenPage={doc ? () => { setSourcePage(true); setPicking(false); } : undefined} />
        : kind === 'js' && !sourcePage
        ? <JsFileInspector key={file.path} source={file.text} path={file.path} readSource={readCanvasSource} onAsk={askInspector}
            onOpenPage={doc ? () => { setSourcePage(true); setPicking(false); } : undefined} />
        : kind === 'md' ? <DocView text={file.text} />
        : kind === 'slides' ? <SlidesView text={file.text} />
        : kind === 'csv' ? <CsvView text={file.text} />
        : kind === 'mmd' ? <DiagramView text={file.text} />
        : kind === 'image' ? <GalleryView files={shown.filter(f => kindOf(f.path) === 'image')} />
        : doc ? <PagePreview doc={doc} width={width} picking={picking} drawing={drawing} panning={panning} strokes={sketch} shoot={shoot}
            onStroke={s => setSketch(k => [...k, s])} onPick={picked} onConsole={l => setLogs(x => [...x.slice(-199), l])} onShot={shot} />
        : null}
      {consoleOpen && (page || output.length > 0) && <ConsoleDrawer lines={lines} onClear={() => setLogs([])} onFix={onFixErrors} />}
    </Stack>
  );
  const editor = (
    <Stack gap={0} grow minH={0} minW={0} className="vesper-canvas-code">
      <CodeEditor value={file.text} lang={langOfFile(file.path)} readOnly={!onEdit || Boolean(version)} textRef={code} label={nameOf(file.path)}
        lit={hover ?? anchor ?? focused?.lines ?? null} busy={busyHere?.lines ?? null} jump={jump} onCursor={selected} onChange={edit} />
    </Stack>
  );
  const railed = rail && (
    <Rail current={file.text} proposal={proposalHere?.text ?? null} proposalNote={proposalHere?.note} notes={notesHere} critiquing={critiquing}
      tab={rail} onTab={setRail} onHover={setHover}
      onTake={i => onTake?.(file.path, i)} onLeave={(i, reason) => onLeave?.(file.path, i, reason)}
      onTakeAll={() => onTakeAll?.(file.path)} onLeaveAll={() => onLeaveAll?.(file.path)}
      onApplyNote={applyNote} onIgnoreNote={n => onIgnoreNote?.(n)} onCritique={onCritique} />
  );
  const left = shownView === 'preview' ? preview : editor;
  const right = railed || (shownView === 'split' ? preview : null);
  // The page's own tools only while the page is in sight (the rail may take its place).
  const pageShown = Boolean(page) && !drawn(kind) && (kind !== 'css' && kind !== 'js' || sourcePage) && (left === preview || right === preview);
  const surfaces = SURFACES.filter(s => s !== 'variants' || variants.length > 0);
  const waiting = (proposalHere ? 1 : 0) + notesHere.length;

  return (
    <Stack gap={0} className="vesper-canvas vesper-canvas-v2">
      <Row gap={1} className="vesper-canvas-head vesper-canvas-head-compact">
        <Icon name="layers" size={15} class="vesper-canvas-mark" />
        <span class="vesper-canvas-title" title={title}>{title}</span>
        <DropdownMenu>
          <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon={SURFACE_ICON[surface]} title={t(`canvas.surface.${surface}`)} /></DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {surfaces.map(s => <DropdownMenuItem key={s} icon={SURFACE_ICON[s]} onClick={() => setSurface(s)}>{t(`canvas.surface.${s}`)}{s === 'variants' ? ` (${variants.length})` : ''}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
        {surface === 'files' && <Tabs value={file.path} onValueChange={choose} className="vesper-canvas-head-files">
          <TabsList className="vesper-canvas-tabs vesper-canvas-icon-tabs" size="sm">
            {shown.map(f => <TabsTrigger key={f.path} value={f.path} icon={KIND_ICON[kindOf(f.path)]} label={nameOf(f.path)} className={`vesper-canvas-file-${kindOf(f.path)}`}>
              {f.changed && <span class="vesper-canvas-dot" title={t('canvas.changed')} />}
              {edited.includes(f.path) && <span class="vesper-canvas-dot is-yours" title={t('canvas.edited_by_you')} />}
            </TabsTrigger>)}
          </TabsList>
        </Tabs>}
        <Spacer />
        {surface === 'files' && hasPreview && kind !== 'image' && <ToggleGroup value={picking ? 'select' : view} onValueChange={(v: string | null) => {
          if (!v) return;
          if (v === 'select') { setView('preview'); setSourcePage(true); setPicking(true); setPanning(false); setDrawing(false); }
          else { setPicking(false); setView(v as View); }
        }} className="is-compact vesper-canvas-view-modes">
          <ToggleGroupItem value="preview" icon="eye" title={t('canvas.preview')} />
          <ToggleGroupItem value="code" icon="code" title={t('canvas.code')} />
          {Boolean(page) && <ToggleGroupItem value="select" icon="selectComponent" title={t('canvas.pick_title')} />}
        </ToggleGroup>}
        {surface === 'files' && (kind === 'css' || kind === 'js') && sourcePage && <Button iconOnly size="sm" variant="ghost"
          icon={KIND_ICON[kind]} title={`Return to ${kind.toUpperCase()} inspector`}
          onClick={() => { setSourcePage(false); setPicking(false); }} />}
        {surface === 'files' && Boolean(page) && <DropdownMenu>
          <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon="viewports" title={width === 'fill' ? t('canvas.width_fill') : `${width}px`} /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {WIDTHS.map(w => <DropdownMenuItem key={w} icon={width === w ? 'check' : 'viewports'} onClick={() => setWidth(w)}>{w === 'fill' ? t('canvas.width_fill') : `${w}px`}</DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>}
        {activity && <Icon name="eye" size={13} class="vesper-canvas-activity" />}
        <DropdownMenu open={more} onOpenChange={setMore}>
          <DropdownMenuTrigger><Button iconOnly size="sm" variant="ghost" icon="moreHorizontal" title={t('canvas.more')} /></DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {surface === 'files' && <>
              {hasPreview && <DropdownMenuItem icon="split" onClick={() => { setPicking(false); setView('split'); }}>{t('canvas.split')}</DropdownMenuItem>}
              {pageShown && <DropdownMenuItem icon="hand" onClick={() => { setPanning(p => !p); setPicking(false); setDrawing(false); }}>{t('canvas.pan')}</DropdownMenuItem>}
              {pageShown && <DropdownMenuItem icon="brush" onClick={() => { setDrawing(d => !d); setPicking(false); setPanning(false); }}>{t('canvas.draw_title')}</DropdownMenuItem>}
              {(page || output.length > 0) && <DropdownMenuItem icon="terminal" onClick={() => setConsoleOpen(o => !o)}>{t('canvas.console')}{errors ? ` (${errors})` : ''}</DropdownMenuItem>}
              {onRun && runnable(extOf(file.path)) && <DropdownMenuItem icon="play" onClick={() => onRun(file.path)}>{t('canvas.run')}</DropdownMenuItem>}
              <DropdownMenuItem icon="note" onClick={() => setRail(r => r ? null : (proposalHere ? 'suggestions' : 'notes'))}>{t('canvas.rail_title')}{waiting ? ` (${waiting})` : ''}</DropdownMenuItem>
              {(versions.length > 0 || onCheckpoint) && <DropdownMenuItem icon="history" onClick={() => setTimeline(v => !v)}>{t('canvas.timeline')}</DropdownMenuItem>}
            </>}
            <DropdownMenuItem icon="bookmark" onClick={() => setBriefOpen(o => !o)}>{t('canvas.brief')}</DropdownMenuItem>
            {doc && <DropdownMenuItem icon="externalLink" onClick={() => openWindow(doc)}>{t('canvas.open_window')}</DropdownMenuItem>}
            {onMaximize && <DropdownMenuItem icon={maximized ? 'minimize' : 'maximize'} onClick={onMaximize}>{t(maximized ? 'canvas.unmaximize' : 'canvas.maximize')}</DropdownMenuItem>}
            {onSendToNote && <DropdownMenuItem icon="note" onClick={() => onSendToNote(file.path)}>{t('canvas.send_to_note')}</DropdownMenuItem>}
            {onCanvases && <DropdownMenuItem icon="layers" onClick={onCanvases}>{t('canvas.others')}</DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>
        {onClose && <Button iconOnly size="sm" variant="ghost" icon="close" title={t('canvas.close')} onClick={onClose} />}
      </Row>

      {briefOpen && (
        <Stack gap={1} className="vesper-canvas-brief">
          <Row gap={1}>
            <Icon name="bookmark" size={13} class="vesper-canvas-mark" />
            <strong>{t('canvas.brief')}</strong>
            <span class="vesper-canvas-muted">{t('canvas.brief_about')}</span>
          </Row>
          <Textarea autoGrow maxRows={4} rows={2} value={briefDraft} maxLength={MAX_BRIEF} placeholder={t('canvas.brief_placeholder')} aria-label={t('canvas.brief')}
            onInput={(e: Event) => setBriefDraft((e.currentTarget as HTMLTextAreaElement).value)} />
          <Row gap={1}>
            <span class="vesper-canvas-muted">{briefDraft.length}/{MAX_BRIEF}</span>
            <Spacer />
            <Button size="sm" variant="ghost" onClick={() => { setBriefDraft(brief); setBriefOpen(false); }}>{t('canvas.cancel')}</Button>
            <Button size="sm" icon="check" onClick={() => { onBrief?.(briefDraft.trim()); setBriefOpen(false); }}>{t('canvas.save')}</Button>
          </Row>
        </Stack>
      )}

      {question && (
        <Row gap={2} wrap className="vesper-canvas-banner is-question">
          <Icon name="bot" size={15} />
          <span class="vesper-canvas-banner-text">{question.text}</span>
          <Spacer />
          {question.options.map(o => <Button key={o} size="sm" variant="outline" onClick={() => onAnswer?.(o)}>{o}</Button>)}
        </Row>
      )}
      {asking && (
        <Row gap={2} className="vesper-canvas-banner is-pick">
          <Icon name="pointer" size={15} />
          <span class="vesper-canvas-banner-text"><strong>{t('canvas.pick_asked')}</strong> {asking}</span>
          <Spacer />
          {picking ? <span class="vesper-canvas-muted">{t('canvas.pick_hint')}</span> : <Button size="sm" variant="outline" icon="pointer" onClick={() => setPicking(true)}>{t('canvas.pick')}</Button>}
        </Row>
      )}
      {wish.length > 0 && onWish && (
        <Row gap={2} wrap className="vesper-canvas-banner vesper-canvas-wish">
          <Icon name="sparkles" size={14} />
          <span class="vesper-canvas-banner-text">{t('canvas.wish', { files: wish.join(', ') })}</span>
          <Button size="sm" variant="outline" icon="bookmark" onClick={() => onWish(true)}>{t('canvas.wish_add')}</Button>
          <Button size="sm" variant="ghost" onClick={() => onWish(false)}>{t('canvas.wish_no')}</Button>
        </Row>
      )}
      {version && (
        <Row gap={2} wrap className="vesper-canvas-banner is-past">
          <Icon name="history" size={15} />
          <span class="vesper-canvas-banner-text">{t('canvas.viewing', { time: version.time, by: version.by })}{version.message && <em> · “{version.message}”</em>}</span>
          <Spacer />
          <Button size="sm" variant="ghost" onClick={() => setViewing(null)}>{t('canvas.back_to_now')}</Button>
          {onRestore && <Button size="sm" variant="outline" icon="refresh" onClick={() => { onRestore(version); setViewing(null); }}>{t('canvas.restore')}</Button>}
        </Row>
      )}
      {surface === 'files' && focused && shownView !== 'preview' && (
        <Row gap={2} className="vesper-canvas-focus">
          <Icon name="crosshair" size={14} />
          <span class="vesper-canvas-focus-where">{t('canvas.lines', { lines: linesLabel(focused.lines) })}</span>
          {focused.note && <span class="vesper-canvas-focus-note">{focused.note}</span>}
          <Spacer />
          <Button size="sm" variant="ghost" onClick={() => setPointed(null)}>{t('canvas.focus_dismiss')}</Button>
        </Row>
      )}
      {surface === 'files' && busyHere && (
        <Row gap={2} className="vesper-canvas-banner is-busy">
          <Spinner size={12} />
          <span class="vesper-canvas-banner-text">{t('canvas.busy', { who: busyHere.label ?? 'Pi', lines: linesLabel(busyHere.lines) })}</span>
          <span class="vesper-canvas-muted">{t('canvas.busy_hint')}</span>
        </Row>
      )}

      <Stack gap={0} grow minH={0} className="vesper-canvas-main">
        {surface === 'files' && <div class={`vesper-canvas-panes${right ? ' is-two' : ''}`}>{left}{right}</div>}
        {surface === 'variants' && (
          <Variants original={shown} variants={variants} width={width} onKeep={v => onKeepVariant?.(v)}
            onMix={text => send({ path: file.path, lines: null, message: text, mode: 'variants' })} />
        )}
        {surface === 'board' && (
          <Board frames={board.frames} arrows={board.arrows} strokes={ink} drawing={inking} onDrawing={setInking} onStroke={s => setInk(k => [...k, s])} />
        )}
        {surface === 'constructor' && <Stack gap={0} className="vesper-canvas-studio"><Constructor /></Stack>}
        {surface === 'drawing' && (
          <Stack gap={0} class="vesper-canvas-studio">
            <Drawing />
            <Button className="vesper-canvas-make-real" icon="sparkles" onClick={makeReal}>{t('canvas.make_real')}</Button>
          </Stack>
        )}
      </Stack>

      {timeline && (versions.length > 0 || onCheckpoint) && surface === 'files' && <Timeline versions={versions} viewing={viewing} onView={setViewing} onCheckpoint={onCheckpoint} />}
      {surface !== 'variants' && !version && !composerDocked && (
        <AskBar path={file.path} kind={kind} anchor={anchor} pick={pick} sketch={surface === 'board' ? ink : sketch} attachment={attachment}
          edited={edited} prompts={prompts} prefill={prefill}
          onClearAnchor={() => { setAnchor(null); setPick(null); }} onClearPick={() => { setPick(null); setAnchor(null); }}
          onClearSketch={() => (surface === 'board' ? setInk([]) : setSketch([]))} onClearAttachment={() => setAttachment(null)}
          onSend={send} />
      )}
    </Stack>
  );
}
