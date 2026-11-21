// ============================================================================
// Vesper Basics — Toolkits
// ============================================================================
// Herramientas de dibujo/edición reutilizables. Autónomo: define sus propios
// tipos, constantes, hook de estado y componentes UI. Luego es importado
// por scratchpad y ui-studio para reutilizar.
// ============================================================================

import { h } from 'preact';
import './toolkits.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Portal } from '/ui/components/basics/_shared/Portal.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { useMediaQuery } from '/ui/components/basics/_shared/useMediaQuery.tsx';
import { Item, ItemActions, ItemContent, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Kbd } from '/ui/components/basics/kbd/Kbd.tsx';
import { SheetContent } from '/ui/components/basics/sheet/Sheet.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { Board, type BoardApi, middlePanVelocity, useBoard, type View, zoomAround } from '/ui/components/basics/board/Board.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { LightboxBar, type CompareMode } from '/ui/components/basics/lightbox/LightboxBar.tsx';
import { CompareCurtain } from '/ui/components/basics/lightbox/CompareCurtain.tsx';
import { useImageCopy } from '/ui/components/basics/lightbox/clipboard.ts';
import { curtainPixel } from '/ui/components/basics/lightbox/compare.ts';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Row, type Size, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '/ui/components/basics/popover/Popover.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';

import {
  type Brush, bbox, bboxAll, BRUSHES, CATEGORIES, center, chaikin, CROP, DEFS, type DrawingState, type El, imageEl, INKS, inPolygon,
  newId, newPage, nodes, type Node, type Page, pictureOf, type Pt, type Shape, SHAPES, SNAP, snapPt, toComponent, type ToolId, TOOLS, toSvg, gradientInk,
  translate, useDrawing,
} from './model.ts';
import { dataUrl, download, toPng } from './export.ts';
import { comparisonPng } from './compare.ts';
import { L } from './labels.ts';
import { BrushSettings, InkPalette } from './InkControls.tsx';

export type Export = 'svg' | 'png' | 'json' | 'import' | 'component' | 'chat' | 'loop';

export const ZOOM = { min: 0.1, max: 10 };

export const FRAMES = [
  { id: '4x3', w: 800, h: 600 },
  { id: '3x4', w: 600, h: 800 },
  { id: '16x9', w: 1280, h: 720 },
  { id: '9x16', w: 720, h: 1280 },
  { id: '1x1', w: 800, h: 800 },
] as const;

// ---------------------------------------------------------------------------
// Bars
// ---------------------------------------------------------------------------

const categoryOf = (tool: ToolId) => TOOLS.find(x => x.id === tool)!.category;
const firstOf = (category: string) => TOOLS.find(x => x.category === category)!.id;
const toolName = (id: ToolId) => L(`studio.d.tool.${id}`);
const shortName = (id: ToolId) => toolName(id).split(/ \(|:/)[0].trim();

/** The tool types (select, strokes, shapes, text, edit) and the tools of the open type. `row` shows both
 *  lists side by side; `flyout` keeps one button and opens the two lists as columns. */
function ToolPicker({ s, size = 'sm', layout = 'row' }: { s: DrawingState; size?: 'xs' | 'sm'; layout?: 'row' | 'flyout' }) {
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState(categoryOf(s.tool));
  const category = categoryOf(s.tool);

  if (layout === 'row') {
    return (
      <>
        <ToggleGroup value={category} onValueChange={(c: string | null) => c && s.setTool(firstOf(c))}>
          {CATEGORIES.map(c => <ToggleGroupItem key={c.id} value={c.id} icon={c.icon} title={L(`studio.d.cat.${c.id}`)} />)}
        </ToggleGroup>
        <Separator orientation="vertical" />
        <ToggleGroup value={s.tool} onValueChange={(v: ToolId | null) => v && s.setTool(v)}>
          {TOOLS.filter(x => x.category === category).map(x => (
            <ToggleGroupItem key={x.id} value={x.id} icon={x.icon} title={`${toolName(x.id)} (${x.key})`} />
          ))}
        </ToggleGroup>
      </>
    );
  }

  const current = TOOLS.find(x => x.id === s.tool)!;
  return (
    <Popover open={open} onOpenChange={(o: boolean) => { setOpen(o); if (o) setShown(category); }}>
      <PopoverTrigger>
        <Button size={size} variant="ghost" icon={current.icon} title={`${toolName(current.id)} (${current.key})`}>{shortName(current.id)}</Button>
      </PopoverTrigger>
      <PopoverContent>
        <Row gap={2} align="start">
          <Stack gap={1}>
            {CATEGORIES.map(c => (
              <Button key={c.id} size={size} variant={c.id === shown ? 'secondary' : 'ghost'} icon={c.icon}
                onClick={() => setShown(c.id)}>{L(`studio.d.cat.${c.id}`)}</Button>
            ))}
          </Stack>
          <Separator orientation="vertical" />
          <Stack gap={1}>
            {TOOLS.filter(x => x.category === shown).map(x => (
              <Button key={x.id} size={size} variant="ghost" active={x.id === s.tool} icon={x.icon} title={toolName(x.id)}
                onClick={() => { s.setTool(x.id); setOpen(false); }}>{shortName(x.id)} <Kbd>{x.key}</Kbd></Button>
            ))}
          </Stack>
        </Row>
      </PopoverContent>
    </Popover>
  );
}

/** Color, width, opacity, dash, glow, grid and snap. */
function LookBar({ s, compact = false, notice }: { s: DrawingState; compact?: boolean; notice?: string }) {
  const { look } = s;
  const size = compact ? 'xs' : 'sm';
  const [colorW, sliderW] = compact ? [30, 60] : [40, 110];
  return (
    <Row gap={2} scroll className={['vesper-drawing-bar', compact && 'vesper-drawing-bar-compact'].filter(Boolean).join(' ')}>
      <ToggleGroup value={look.color} onValueChange={(c: string | null) => c && s.setLook({ color: c })}>
        {INKS.map(c => (
          <ToggleGroupItem key={c} value={c} title={c === 'currentColor' ? L('studio.d.ink') : c}>
            <span class="vesper-drawing-ink" style={{ background: c }} />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <Stack w={colorW}>
        <Input type="color" className="vesper-drawing-custom" title={L('studio.d.ink_custom')} value={look.color.startsWith('#') ? look.color : '#ffffff'}
          onInput={(e: Event) => s.setLook({ color: (e.currentTarget as HTMLInputElement).value })} />
      </Stack>
      {!compact && <TypographyMuted>{L('studio.d.width')}</TypographyMuted>}
      <Stack w={sliderW}>
        <Slider label={L('studio.d.width')} value={[look.width]} min={1} max={48} onValueChange={([w]) => s.setLook({ width: w })} />
      </Stack>
      {!compact && <TypographyMuted>{L('studio.d.opacity')}</TypographyMuted>}
      <Stack w={sliderW}>
        <Slider label={L('studio.d.opacity')} value={[Math.round(look.opacity * 100)]} min={8} max={100} format={v => `${v}%`}
          onValueChange={([o]) => s.setLook({ opacity: o / 100 })} />
      </Stack>
      <Toggle size={size} variant="outline" pressed={look.dash} onPressedChange={() => s.setLook({ dash: !look.dash })}>{L('studio.d.dash')}</Toggle>
      <Toggle size={size} variant="outline" pressed={look.glow} onPressedChange={() => s.setLook({ glow: !look.glow })}>{L('studio.d.glow')}</Toggle>
      <Separator orientation="vertical" />
      <Toggle size={size} variant="outline" pressed={s.grid} onPressedChange={s.toggleGrid}>{L('studio.d.grid')}</Toggle>
      <Toggle size={size} variant="outline" pressed={s.snapOn} onPressedChange={s.toggleSnap}>{L('studio.d.snap')}</Toggle>
      {notice && <TypographyMuted>{notice}</TypographyMuted>}
    </Row>
  );
}

/** Tools, zoom, history, frames, export, pages, help. `send` shows the exports that go to the chat. */
function ToolBar({ s, onZoom, onFit, onFrame, onExport, onPages, onHelp, send = false }: {
  s: DrawingState; onZoom: (f: number) => void; onFit: () => void; onFrame: (w: number, h: number, label: string) => void;
  onExport: (what: Export) => void; onPages: () => void; onHelp: () => void; send?: boolean;
}) {
  const [menu, setMenu] = useState<'frames' | 'export' | null>(null);
  const has = s.selected.length > 0;
  return (
    <Row gap={1} scroll className="vesper-drawing-bar">
      <ToolPicker s={s} />
      <Separator orientation="vertical" />
      <Button iconOnly size="sm" variant="ghost" icon="zoomOut" title={L('studio.d.zoom_out')} onClick={() => onZoom(1 / 1.2)} />
      <TypographyMuted>{Math.round(s.view.z * 100)}%</TypographyMuted>
      <Button iconOnly size="sm" variant="ghost" icon="zoomIn" title={L('studio.d.zoom_in')} onClick={() => onZoom(1.2)} />
      <Button iconOnly size="sm" variant="ghost" icon="crosshair" title={L('studio.d.fit')} onClick={onFit} />
      <Separator orientation="vertical" />
      <Button iconOnly size="sm" variant="ghost" icon="undo" title={L('studio.d.undo')} disabled={!s.canUndo} onClick={s.undo} />
      <Button iconOnly size="sm" variant="ghost" icon="redo" title={L('studio.d.redo')} disabled={!s.canRedo} onClick={s.redo} />
      <Button iconOnly size="sm" variant="ghost" icon="copy" title={L('studio.d.duplicate')} disabled={!has} onClick={() => s.duplicate(s.selected)} />
      <Button iconOnly size="sm" variant="ghost" icon="trash" title={L('studio.d.delete')} disabled={!has} onClick={() => s.remove(s.selected)} />
      <Separator orientation="vertical" />
      <DropdownMenu open={menu === 'frames'} onOpenChange={(o: boolean) => setMenu(o ? 'frames' : null)}>
        <DropdownMenuTrigger><Button size="sm" variant="ghost" icon="frame" title={L('studio.d.frame_hint')}>{L('studio.d.frame')}</Button></DropdownMenuTrigger>
        <DropdownMenuContent open={menu === 'frames'} closeMenu={() => setMenu(null)}>
          <DropdownMenuLabel>{L('studio.d.frame_hint')}</DropdownMenuLabel>
          {FRAMES.map(f => (
            <DropdownMenuItem key={f.id} icon="frame" onClick={() => { onFrame(f.w, f.h, L(`studio.c.frames.${f.id}`)); setMenu(null); }}>
              {L(`studio.c.frames.${f.id}`)} · {f.w}×{f.h}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu open={menu === 'export'} onOpenChange={(o: boolean) => setMenu(o ? 'export' : null)}>
        <DropdownMenuTrigger><Button size="sm" variant="ghost" icon="download">{L('studio.d.export')}</Button></DropdownMenuTrigger>
        <DropdownMenuContent open={menu === 'export'} closeMenu={() => setMenu(null)}>
          {(['svg', 'png', 'json'] as const).map(w => (
            <DropdownMenuItem key={w} icon="download" onClick={() => { onExport(w); setMenu(null); }}>{L(`studio.d.export_${w}`)}</DropdownMenuItem>
          ))}
          <DropdownMenuItem icon="upload" onClick={() => { onExport('import'); setMenu(null); }}>{L('studio.d.import')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem icon="package" onClick={() => { onExport('component'); setMenu(null); }}>{L('studio.d.component')}</DropdownMenuItem>
          {send && <DropdownMenuItem icon="send" onClick={() => { onExport('chat'); setMenu(null); }}>{L('studio.d.export_chat')}</DropdownMenuItem>}
          {send && <DropdownMenuItem icon="repeat" onClick={() => { onExport('loop'); setMenu(null); }}>{L('studio.d.export_loop')}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button iconOnly size="sm" variant="ghost" icon="sidebarExpand" title={L('studio.d.pages')} onClick={onPages} />
      <Button iconOnly size="sm" variant="ghost" icon="info" title={L('studio.d.help')} onClick={onHelp} />
    </Row>
  );
}

// ---------------------------------------------------------------------------
// Drawing Stage — SVG canvas con gestos, zoom, paneo, export
// ---------------------------------------------------------------------------

type Gesture =
  | { mode: 'pan'; last: Pt; start: Pt; middle: boolean; moved: boolean }
  | { mode: 'move'; start: Pt; ids: string[]; from: Page[]; els: El[]; moved: boolean }
  | { mode: 'erase'; from: Page[]; gone: Set<string> }
  | { mode: 'lasso' }
  | { mode: 'draw' };

const typing = (e: KeyboardEvent) => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');
const hitId = (x: number, y: number) => (document.elementFromPoint(x, y)?.closest('[data-id]') as SVGElement | null)?.dataset.id;

// --- ElView & Pages ---------------------------------------------------------

function NodeView({ n }: { n: Node }) {
  return h(n.tag, n.attrs, n.lines?.map((l, i) => <tspan key={i} x={n.attrs.x} dy={i ? n.lineHeight : 0}>{l}</tspan>));
}

/** One element. `hit`: tagged for the pointer, with a wide invisible twin of every line. */
export function ElView({ el, hit = false }: { el: El; hit?: boolean }) {
  const ns = nodes(el);
  return (
    <g data-id={hit ? el.id : undefined}>
      {ns.map((n, i) => <NodeView key={i} n={n} />)}
      {hit && ns.filter(n => n.tag === 'path').map((n, i) => (
        <path key={`hit${i}`} d={n.attrs.d as string} transform={n.attrs.transform as string | undefined} fill="none" stroke="transparent" stroke-width={Number(n.attrs['stroke-width']) + 12} />
      ))}
    </g>
  );
}

export function Pages({ s, w }: { s: DrawingState; w: Size }) {
  const stop = (fn: () => void) => (e: Event) => { e.stopPropagation(); fn(); };
  return (
    <Stack gap={1} w={w} h="fill" overflow="scroll-y" className="vesper-drawing-pages">
      <Row>
        <TypographyMuted>{L('studio.d.pages')}</TypographyMuted>
        <Spacer />
        <Button iconOnly size="sm" variant="ghost" icon="plus" title={L('studio.d.page_add')} onClick={s.addPage} />
      </Row>
      {s.pages.map((p, i) => (
        <Item key={p.id} variant="outline" active={i === s.cur} onClick={() => s.go(i)}>
          <ItemContent>
            <Thumb els={p.els} />
            <ItemTitle>{L('studio.d.page', { n: p.name })}</ItemTitle>
          </ItemContent>
          <ItemActions>
            <Button iconOnly size="sm" variant="ghost" icon="chevronUp" title={L('studio.d.page_up')} disabled={!i} onClick={stop(() => s.movePage(i, -1))} />
            <Button iconOnly size="sm" variant="ghost" icon="chevronDown" title={L('studio.d.page_down')} disabled={i === s.pages.length - 1} onClick={stop(() => s.movePage(i, 1))} />
            <Button iconOnly size="sm" variant="ghost" icon="duplicateTab" title={L('studio.d.page_duplicate')} onClick={stop(() => s.duplicatePage(i))} />
            <Button iconOnly size="sm" variant="ghost" icon="trash" title={L('studio.d.page_delete')} onClick={stop(() => s.deletePage(i))} />
          </ItemActions>
        </Item>
      ))}
    </Stack>
  );
}

function Thumb({ els }: { els: El[] }) {
  const b = bboxAll(els);
  return (
    <svg class="vesper-drawing-thumb" viewBox={b ? `${b.x - 8} ${b.y - 8} ${b.w + 16} ${b.h + 16}` : '0 0 160 90'} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
      {els.map(e => <ElView key={e.id} el={e} />)}
    </svg>
  );
}

/** Pictures pasted or dropped on an editor land in the middle of what the board shows, at their own size. */
function useImages(s: DrawingState, board: BoardApi) {
  const addImages = (files: File[]) => files.filter(f => f.type.startsWith('image/')).forEach(async f => {
    const src = await dataUrl(f);
    const img = new Image();
    img.onload = () => {
      const v = board.visible(), c = { x: v.x + v.w / 2, y: v.y + v.h / 2 };
      s.add(imageEl(src, img.naturalWidth, img.naturalHeight, { x: Math.round(c.x - img.naturalWidth / 2), y: Math.round(c.y - img.naturalHeight / 2) }));
    };
    img.src = src;
  });
  const drop = {
    onPaste: (e: ClipboardEvent) => {
      const files = [...(e.clipboardData?.files ?? [])].filter(f => f.type.startsWith('image/'));
      if (files.length && !typing(e as unknown as KeyboardEvent)) { e.preventDefault(); e.stopPropagation(); addImages(files); }
    },
    onDragOver: (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); },
    onDrop: (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files ?? [])].filter(f => f.type.startsWith('image/'));
      if (files.length) { e.preventDefault(); e.stopPropagation(); addImages(files); }
    },
  };
  return { addImages, drop };
}

/** The drawing surface's gestures: pointer tools, the text box and the draft, as an SVG `layer` to put inside a
 *  Board. Shared by every editor so the tools are written once. */
function useStage(s: DrawingState, board: BoardApi) {
  const stage = useRef<SVGSVGElement>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [draft, setDraft] = useState<El | null>(null);
  const [penUndone, setPenUndone] = useState<El[]>([]);
  const [lasso, setLasso] = useState<Pt[] | null>(null);
  const [text, setText] = useState<{ at: Pt; id?: string; value: string; size: number } | null>(null);
  const wrap = board.ref;
  const { view } = s;
  const autoPan = useRef<{ anchor: Pt; pointer: Pt; frame: number } | null>(null);
  const autoPanDispose = useRef<() => void>(() => {});
  const stopAutoPan = () => {
    autoPanDispose.current();
    autoPanDispose.current = () => {};
    if (autoPan.current) cancelAnimationFrame(autoPan.current.frame);
    autoPan.current = null;
    stage.current?.removeAttribute('data-middle-pan');
  };
  const startAutoPan = (anchor: Pt) => {
    stopAutoPan();
    const track = (e: PointerEvent) => {
      if (autoPan.current) autoPan.current.pointer = { x: e.clientX, y: e.clientY };
    };
    const stopOutside = (e: PointerEvent) => {
      if (!stage.current?.contains(e.target as globalThis.Node)) stopAutoPan();
    };
    const stopOnEscape = (e: KeyboardEvent) => { if (e.key === 'Escape') stopAutoPan(); };
    const step = () => {
      const state = autoPan.current;
      if (!state) return;
      const dx = middlePanVelocity(state.anchor.x - state.pointer.x);
      const dy = middlePanVelocity(state.anchor.y - state.pointer.y);
      if (dx || dy) s.setView(v => ({ ...v, x: v.x + dx, y: v.y + dy }));
      state.frame = requestAnimationFrame(step);
    };
    autoPan.current = { anchor, pointer: anchor, frame: requestAnimationFrame(step) };
    stage.current?.setAttribute('data-middle-pan', 'true');
    window.addEventListener('pointermove', track);
    window.addEventListener('pointerdown', stopOutside, true);
    window.addEventListener('keydown', stopOnEscape, true);
    window.addEventListener('blur', stopAutoPan);
    autoPanDispose.current = () => {
      window.removeEventListener('pointermove', track);
      window.removeEventListener('pointerdown', stopOutside, true);
      window.removeEventListener('keydown', stopOnEscape, true);
      window.removeEventListener('blur', stopAutoPan);
    };
  };
  useEffect(() => () => {
    autoPanDispose.current();
    if (autoPan.current) cancelAnimationFrame(autoPan.current.frame);
    autoPan.current = null;
  }, []);

  const rect = () => stage.current!.getBoundingClientRect();
  const world = (e: { clientX: number; clientY: number }): Pt => {
    const r = rect();
    return { x: (e.clientX - r.left - view.x) / view.z, y: (e.clientY - r.top - view.y) / view.z };
  };
  const base = () => ({ id: newId(), ...s.look, rotate: 0, flip: false });
  const accent = () => getComputedStyle(wrap.current!).getPropertyValue('--vesper-accent').trim() || '#c2182a';
  const stroke = (brush: Brush, p: Pt): El => ({ ...base(), kind: 'stroke', brush, points: [p] });
  useEffect(() => { textBox.current?.focus(); }, [!!text]);

  const openText = (at: Pt, el?: El) => setText(el?.kind === 'text'
    ? { at: el.at, id: el.id, value: el.text, size: el.size }
    : { at, value: '', size: Math.max(14, s.look.width * 6) });
  const commitText = () => {
    if (!text) return;
    const value = text.value.replace(/\s+$/, '');
    if (text.id) {
      if (value) s.change([text.id], e => (e.kind === 'text' ? { ...e, text: value } : e));
      else s.remove([text.id]);
    } else if (value) s.add({ ...base(), kind: 'text', at: snapPt(text.at, s.snapOn), text: value, size: text.size });
    setText(null);
  };
  const finishPen = (pageId = s.page.id) => {
    if (draft?.kind === 'stroke' && draft.brush === 'pen') {
      const points = draft.points.filter((p, i, all) => !i || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
      if (points.length > 1) s.addToPage(pageId, { ...draft, points });
    }
    setDraft(null);
    setPenUndone([]);
  };
  const undoPen = () => {
    if (draft?.kind !== 'stroke' || draft.brush !== 'pen') return false;
    setPenUndone(p => [...p, draft]);
    setDraft(draft.points.length > 1 ? { ...draft, points: draft.points.slice(0, -1) } : null);
    return true;
  };
  const redoPen = () => {
    if (!penUndone.length) return false;
    setDraft(penUndone[penUndone.length - 1]);
    setPenUndone(p => p.slice(0, -1));
    return true;
  };
  const pendingOnUnmount = useRef({ draft, pageId: s.page.id, persist: s.persistPending });
  pendingOnUnmount.current = { draft, pageId: s.page.id, persist: s.persistPending };
  useEffect(() => () => {
    const { draft: pending, pageId, persist } = pendingOnUnmount.current;
    if (pending?.kind !== 'stroke' || pending.brush !== 'pen') return;
    const points = pending.points.filter((p, i, all) => !i || p.x !== all[i - 1].x || p.y !== all[i - 1].y);
    if (points.length > 1) persist(pageId, { ...pending, points });
  }, []);
  const previousScope = useRef({ tool: s.tool, pageId: s.page.id });
  useEffect(() => {
    const before = previousScope.current;
    if (before.tool === s.tool && before.pageId === s.page.id) return;
    stopAutoPan();
    if (before.tool === 'pen' && draft?.kind === 'stroke' && draft.brush === 'pen') finishPen(before.pageId);
    else { setDraft(null); setPenUndone([]); }
    gesture.current = null;
    setLasso(null);
    previousScope.current = { tool: s.tool, pageId: s.page.id };
  }, [s.tool, s.page.id]);
  const erase = (e: PointerEvent, g: Extract<Gesture, { mode: 'erase' }>) => {
    const id = hitId(e.clientX, e.clientY);
    if (!id || g.gone.has(id)) return;
    g.gone.add(id);
    s.preview(g.from[s.cur].els.filter(x => !g.gone.has(x.id)));
  };

  const down = (e: PointerEvent) => {
    if (e.button === 1) e.preventDefault(); // Do not auto-scroll the surrounding Scratchpad page.
    if (autoPan.current) {
      stopAutoPan();
      if (e.button === 1) return; // A second middle click ends auto-pan.
    }
    if (text) return;
    stage.current?.closest<HTMLElement>('.vesper-drawing, .vesper-toolkit-image')?.focus({ preventScroll: true });
    const p = world(e);
    const tool = s.tool;
    stage.current!.setPointerCapture(e.pointerId);
    if (e.button === 1 || tool === 'hand') {
      const point = { x: e.clientX, y: e.clientY };
      gesture.current = { mode: 'pan', last: point, start: point, middle: e.button === 1, moved: false };
      return;
    }
    if (e.button !== 0) return;
    if (tool === 'zoom') { const r = rect(); s.setView(v => zoomAround(v, e.clientX - r.left, e.clientY - r.top, e.altKey || e.shiftKey ? 1 / 1.25 : 1.25)); return; }
    const id = hitId(e.clientX, e.clientY);
    const el = id ? s.page.els.find(x => x.id === id) : undefined;
    switch (tool) {
      case 'select': {
        if (!el) { s.setSelected([]); return; }
        const add = e.shiftKey || e.ctrlKey || e.metaKey;
        const sel = add ? (s.selected.includes(el.id) ? s.selected.filter(i => i !== el.id) : [...s.selected, el.id]) : s.selected.includes(el.id) ? s.selected : [el.id];
        s.setSelected(sel);
        if (!add) gesture.current = { mode: 'move', start: p, ids: sel, from: s.pages, els: s.page.els, moved: false };
        return;
      }
      case 'lasso': gesture.current = { mode: 'lasso' }; setLasso([p]); return;
      case 'eraser': { const g = { mode: 'erase' as const, from: s.pages, gone: new Set<string>() }; gesture.current = g; erase(e, g); return; }
      case 'eyedropper': if (el) s.setLook({ color: el.color }); return;
      case 'smooth': if (el?.kind === 'stroke') s.change([el.id], x => (x.kind === 'stroke' ? { ...x, points: chaikin(x.points) } : x)); return;
      case 'rotate': if (el) s.change([el.id], x => ({ ...x, rotate: (x.rotate + (e.shiftKey ? -15 : 15)) % 360 })); return;
      case 'flip': if (el) s.change([el.id], x => ({ ...x, flip: !x.flip })); return;
      case 'text': openText(p, el); return;
      case 'pen': {
        setPenUndone([]);
        const q = snapPt(p, s.snapOn);
        setDraft(d => (d?.kind === 'stroke' && d.brush === 'pen' ? { ...d, points: [...d.points, q] } : stroke('pen', q)));
        return;
      }
    }
    if (BRUSHES.includes(tool)) setDraft(stroke(tool as Brush, p));
    else if (SHAPES.includes(tool)) { const q = snapPt(p, s.snapOn); setDraft({ ...base(), kind: 'shape', shape: tool as Shape, a: q, b: q }); }
    else if (tool === 'crop') { const q = snapPt(p, s.snapOn); setDraft({ ...base(), color: accent(), kind: 'frame', label: CROP, a: q, b: q }); }
    else return;
    gesture.current = { mode: 'draw' };
  };

  const move = (e: PointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    if (g.mode === 'pan') {
      const dx = e.clientX - g.last.x, dy = e.clientY - g.last.y;
      g.moved ||= Math.hypot(e.clientX - g.start.x, e.clientY - g.start.y) > 4;
      g.last = { x: e.clientX, y: e.clientY };
      s.setView(v => ({ ...v, x: v.x + dx, y: v.y + dy }));
      return;
    }
    if (g.mode === 'erase') { erase(e, g); return; }
    const p = world(e);
    if (g.mode === 'move') {
      let dx = p.x - g.start.x, dy = p.y - g.start.y;
      if (s.snapOn) { dx = Math.round(dx / SNAP) * SNAP; dy = Math.round(dy / SNAP) * SNAP; }
      g.moved = !!(dx || dy);
      s.preview(g.els.map(x => (g.ids.includes(x.id) ? translate(x, dx, dy) : x)));
    } else if (g.mode === 'lasso') setLasso(l => l && [...l, p]);
    else setDraft(d => (d?.kind === 'stroke' ? { ...d, points: [...d.points, p] } : d?.kind === 'shape' || d?.kind === 'frame' ? { ...d, b: snapPt(p, s.snapOn) } : d));
  };

  const up = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.mode === 'pan' && g.middle && !g.moved) startAutoPan(g.start);
    else if (g.mode === 'move' && g.moved) s.setEls(s.page.els, g.from);
    else if (g.mode === 'erase' && g.gone.size) { s.setEls(g.from[s.cur].els.filter(x => !g.gone.has(x.id)), g.from); s.setSelected([]); }
    else if (g.mode === 'lasso' && lasso) { s.setSelected(s.page.els.filter(x => inPolygon(center(x), lasso)).map(x => x.id)); setLasso(null); }
    else if (g.mode === 'draw' && draft) {
      const b = bbox(draft);
      if (draft.kind === 'frame' && b.w > 2 && b.h > 2) s.setEls([...s.page.els.filter(e => !(e.kind === 'frame' && e.label === CROP)), draft]);
      else if (draft.kind === 'stroke' || b.w > 2 || b.h > 2) s.add(draft);
      setDraft(null);
    }
  };

  const cancelGesture = () => {
    stopAutoPan();
    const g = gesture.current;
    gesture.current = null;
    if (g?.mode === 'move') s.preview(g.els);
    else if (g?.mode === 'erase') s.preview(g.from[s.cur].els);
    else if (g?.mode === 'draw') setDraft(null);
    if (g?.mode === 'lasso') setLasso(null);
  };

  const dbl = (e: MouseEvent) => {
    if (s.tool === 'pen') { finishPen(); return; }
    if (s.tool !== 'select') return;
    const id = hitId(e.clientX, e.clientY);
    const el = s.page.els.find(x => x.id === id);
    if (el?.kind === 'text') openText(el.at, el);
  };

  const layer = (
    <>
      <svg ref={stage} class="vesper-drawing-stage" data-tool={s.tool} data-page-id={s.page.id}
        onPointerDown={down} onMouseDown={(e: MouseEvent) => { if (e.button === 1 || s.tool === 'text') e.preventDefault(); }}
        onAuxClick={(e: MouseEvent) => { if (e.button === 1) e.preventDefault(); }}
        onPointerMove={move} onPointerUp={up} onPointerCancel={cancelGesture}
        onLostPointerCapture={() => { if (gesture.current) cancelGesture(); }} onDblClick={dbl}>
        <defs dangerouslySetInnerHTML={{ __html: DEFS }} />
        <g transform={`translate(${view.x} ${view.y}) scale(${view.z})`}>
          {s.page.els.map(el => <ElView key={el.id} el={el} hit />)}
          {draft && <ElView el={draft} />}
          {s.page.els.filter(el => s.selected.includes(el.id)).map(el => {
            const b = bbox(el);
            return <rect key={`sel${el.id}`} class="vesper-drawing-selection" x={b.x - 4} y={b.y - 4} width={b.w + 8} height={b.h + 8} />;
          })}
          {lasso && <polyline class="vesper-drawing-lasso" points={lasso.map(p => `${p.x},${p.y}`).join(' ')} />}
        </g>
      </svg>
      {text && (
        <textarea ref={textBox} class="vesper-drawing-text" value={text.value} spellcheck={false}
          style={{ left: `${text.at.x * view.z + view.x}px`, top: `${text.at.y * view.z + view.y}px`, fontSize: `${text.size * view.z}px`, color: gradientInk(s.look.color)?.from ?? s.look.color }}
          onInput={(e: Event) => setText({ ...text, value: (e.currentTarget as HTMLTextAreaElement).value })}
          onBlur={commitText}
          onKeyDown={(e: KeyboardEvent) => {
            e.stopPropagation();
            if (e.key === 'Escape') setText(null);
            else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) (e.currentTarget as HTMLTextAreaElement).blur();
          }} />
      )}
    </>
  );

  return { stage, layer, base, accent, finishPen, undoPen, redoPen, cancel: () => { cancelGesture(); setDraft(null); setPenUndone([]); } };
}

/** What only an app can do with a drawing, handed in by it. `ctx` is the page as the board shows it. */
export interface DrawingActions {
  /** The page as a picture into the chat's composer, with `ask` and words to go with it. */
  chat?: (ask: string | undefined, ctx: DrawingContext) => void;
  /** The page is the goal; the model builds it and looks at its result until they match. */
  loop?: (ctx: DrawingContext) => void;
  /** The "build it" button of the component dialog. */
  component?: (ctx: DrawingContext) => void;
}

export interface DrawingContext { els: El[]; picture: ReturnType<typeof pictureOf>; ink: string; paper: string }

/** The board with its bars, pages and dialogs, on a state it is given (so the app can listen to it too).
 *  `extra` goes under the look bar. */
export function DrawingView({ s, initial, compact = false, actions, extra }: {
  s: DrawingState; initial?: Page[]; compact?: boolean; actions?: DrawingActions; extra?: any;
}) {
  const board: BoardApi = { ...useBoard({ view: s.view, setView: s.setView, ...ZOOM }), grid: s.grid };
  const wrap = board.ref;
  const st = useStage(s, board);
  const { stage } = st;
  const file = useRef<HTMLInputElement>(null);
  const narrow = useMediaQuery('(max-width: 900px)');
  // Narrow, the pages are a sheet over everything: it opens when asked, never by itself.
  const [pagesOpen, setPagesOpen] = useState(() => !compact && !narrow);
  const [dialog, setDialog] = useState<'help' | 'component' | null>(null);
  const [notice, setNotice] = useState('');
  const { base, accent, finishPen } = st;

  const middle = () => { const v = board.visible(); return { x: v.x + v.w / 2, y: v.y + v.h / 2 }; };
  const zoom = board.zoom;
  const fit = () => board.fit(bboxAll(s.page.els));
  const context = (): DrawingContext => ({
    els: s.page.els, picture: pictureOf(s.page.els),
    ink: getComputedStyle(stage.current!).color, paper: getComputedStyle(wrap.current!).backgroundColor,
  });

  useEffect(() => {
    if (!initial?.some(p => p.els.length)) return;
    const frame = requestAnimationFrame(fit);
    return () => cancelAnimationFrame(frame);
  }, []);

  const frame = (w: number, h: number, label: string) => {
    const c = middle();
    const a = { x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2) };
    s.setEls([{ ...base(), color: accent(), kind: 'frame', label, a, b: { x: a.x + w, y: a.y + h } }, ...s.page.els]);
  };

  const exportAs = (what: Export) => {
    const { ink, paper } = context();
    if (what === 'svg') download(new Blob([toSvg(s.page.els, paper, ink)], { type: 'image/svg+xml' }), 'drawing.svg');
    else if (what === 'json') download(new Blob([JSON.stringify({ v: 1, pages: s.pages })], { type: 'application/json' }), 'drawing.json');
    else if (what === 'import') file.current?.click();
    else if (what === 'component') setDialog('component');
    else if (what === 'chat') actions?.chat?.(undefined, context());
    else if (what === 'loop') actions?.loop?.(context());
    else toPng(toSvg(s.page.els, paper, ink), 2).then(b => download(b, 'drawing.png'));
  };

  const { drop } = useImages(s, board);
  const importFile = async (f: File) => {
    try {
      const d = JSON.parse(await f.text());
      if (!Array.isArray(d?.pages) || !d.pages.length || !d.pages.every((p: Page) => Array.isArray(p?.els))) throw new Error();
      s.load(d.pages);
      setNotice('');
    } catch { setNotice(L('studio.d.import_bad')); }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (typing(e)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); if (!st.undoPen()) s.undo(); }
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); if (!st.redoPen()) s.redo(); }
    else if (mod && k === 'd' && s.selected.length) { e.preventDefault(); s.duplicate(s.selected); }
    else if (mod) return;
    else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selected.length) { e.preventDefault(); s.remove(s.selected); }
    else if (e.key === 'Escape') { st.cancel(); s.setSelected([]); }
    else if (e.key === 'Enter') finishPen();
    else if (e.key.startsWith('Arrow') && s.selected.length) {
      e.preventDefault();
      const n = e.shiftKey ? 10 : 1;
      s.change(s.selected, x => translate(x, k === 'arrowleft' ? -n : k === 'arrowright' ? n : 0, k === 'arrowup' ? -n : k === 'arrowdown' ? n : 0));
    }
    else if (e.key === '+' || e.key === '=') zoom(1.2);
    else if (e.key === '-') zoom(1 / 1.2);
    else if (e.key === '0') fit();
    else if (e.key === '[') s.go(s.cur - 1);
    else if (e.key === ']') s.go(s.cur + 1);
    else { const tool = TOOLS.find(x => x.key === e.key.toUpperCase()); if (tool) s.setTool(tool.id); }
  };

  const pages = <Pages s={s} w={narrow ? 'fill' : 200} />;

  return (
    <Stack gap={0} w="fill" h={compact ? undefined : 'fill'} className={['vesper-drawing', compact && 'is-compact'].filter(Boolean).join(' ')} tabIndex={0}
      onKeyDown={(e: KeyboardEvent) => { onKeyDown(e); if (compact) e.stopPropagation(); }} {...drop}>
      <ToolBar s={s} send={!!actions?.chat} onZoom={zoom} onFit={fit} onFrame={frame} onExport={exportAs} onPages={() => setPagesOpen(o => !o)} onHelp={() => setDialog('help')} />
      <LookBar s={s} notice={notice} />
      {extra}
      <Row gap={0} align="stretch" w="fill" h="fill">
        {pagesOpen && !narrow && pages}
        {pagesOpen && narrow && <SheetContent open side="left" onOpenChange={() => setPagesOpen(false)}>{pages}</SheetContent>}
        <Board b={board} pan={false} className="vesper-drawing-paper">
          {st.layer}
        </Board>
      </Row>
      <input ref={file} type="file" accept="application/json" hidden
        onChange={(e: Event) => { const f = (e.currentTarget as HTMLInputElement).files?.[0]; if (f) importFile(f); (e.currentTarget as HTMLInputElement).value = ''; }} />
      {dialog === 'component' && (
        <DialogContent open onOpenChange={() => setDialog(null)} className="vesper-drawing-code">
          <DialogHeader><DialogTitle>{L('studio.d.component_title')}</DialogTitle></DialogHeader>
          <CodeView lang="tsx" text={toComponent(s.page.els)} />
          {actions?.component && (
            <DialogFooter>
              <TypographyMuted>{L('studio.d.component_build_about')}</TypographyMuted>
              <Button variant="primary" icon="send" disabled={!s.page.els.length} onClick={() => { actions.component!(context()); setDialog(null); }}>{L('studio.d.component_build')}</Button>
            </DialogFooter>
          )}
        </DialogContent>
      )}
      {dialog === 'help' && (
        <DialogContent open onOpenChange={() => setDialog(null)}>
          <DialogHeader><DialogTitle>{L('studio.d.help')}</DialogTitle></DialogHeader>
          <Stack gap={2}>
            <Row wrap gap={1}>{TOOLS.map(x => <span key={x.id} title={toolName(x.id)}><Kbd>{x.key}</Kbd></span>)}</Row>
            {(['undo', 'delete', 'duplicate', 'nudge', 'zoom', 'fit', 'pages', 'pen', 'text', 'rotate'] as const).map(k => (
              <Row key={k} gap={2}><Kbd>{L(`studio.d.keys.${k}`)}</Kbd><TypographyMuted>{L(`studio.d.keys.${k}_hint`)}</TypographyMuted></Row>
            ))}
            <TypographyMuted>{L('studio.d.kept')}</TypographyMuted>
          </Stack>
        </DialogContent>
      )}
    </Stack>
  );
}

export function Drawing({ initial, onChange, compact = false }: { initial?: Page[]; onChange?: (pages: Page[]) => void; compact?: boolean } = {}) {
  const s = useDrawing(initial, onChange);
  return <DrawingView s={s} initial={initial} compact={compact} />;
}

// ---------------------------------------------------------------------------
// Image Editor: a picture on the board with the image bar. The wrench opens the
// drawing tools (type and variant behind one button, then the look), and the
// bar's rotate, mirror, crop and download act on the picture itself.
// ---------------------------------------------------------------------------

export function ImageEditor({ src, pages, onPages, onChange, onPaint, onClose, onPrevious, onNext, mediaIndex, mediaCount, actions, tools = false }: {
  src: string; pages?: Page[]; onPages?: (pages: Page[]) => void; onChange?: (dataUrl: string) => void;
  /** Hands the picture as it is now to a board of its own: the wrench calls this instead of opening the tools. */
  onPaint?: (dataUrl: string, edited: boolean) => void;
  onClose?: () => void; tools?: boolean;
  onPrevious?: () => void; onNext?: () => void; mediaIndex?: number; mediaCount?: number;
  actions?: readonly { icon: string; title: string; onClick: () => void }[];
}) {
  const s = useDrawing(pages, onPages, false);
  const board: BoardApi = { ...useBoard({ view: s.view, setView: s.setView, ...ZOOM }), grid: s.grid };
  const st = useStage(s, board);
  const { drop } = useImages(s, board);
  const [open, setOpen] = useState(tools);
  const [original, setOriginal] = useState<El | null>(null);
  const [compareMode, setCompareMode] = useState<CompareMode>('edited');
  const [split, setSplit] = useState(50);
  const { copy: copyImage, copying, status: copyStatus } = useImageCopy(() => {
    if (!original) throw new Error('Original unavailable');
    const area = pictureOf(s.page.els).area ?? bbox(original);
    const width = board.ref.current?.getBoundingClientRect().width ?? area.w;
    const pixel = curtainPixel(split, width, s.view, area.x);
    return comparisonPng(original, s.page.els, compareMode, split, getComputedStyle(st.stage.current!).color, pixel);
  });
  const lastTool = useRef<ToolId>('pencil');
  const pictureId = () => s.page.els.find(e => e.kind === 'image')?.id ?? '';
  // useImageCopy owns the timed copy-status reset.

  useEffect(() => {
    s.setTool(open ? lastTool.current : 'hand');
    let cancelled = false;
    let frame: number | null = null;
    let image: HTMLImageElement | null = null;
    const controller = new AbortController();
    const load = async () => {
      // SVG-to-PNG export needs embedded image bytes, not an external file URL.
      const embedded = await fetch(src, { signal: controller.signal }).then(r => { if (!r.ok) throw new Error('image'); return r.blob(); }).then(dataUrl).catch(() => src);
      if (cancelled) return;
      const img = new Image();
      image = img;
      img.onload = () => {
        if (cancelled) return;
        const existing = s.page.els.find(el => el.kind === 'image');
        const before = existing?.kind === 'image'
          ? { ...existing, src: embedded, rotate: 0, flip: false }
          : imageEl(embedded, img.naturalWidth, img.naturalHeight);
        setOriginal(before);
        if (pages?.some(p => p.els.length)) { frame = requestAnimationFrame(() => board.fit(bboxAll(s.page.els))); return; }
        s.preview([before]);
        onPages?.([{ ...s.pages[0], els: [before] }]);
        frame = requestAnimationFrame(() => board.fit(bbox(before)));
      };
      img.src = embedded;
    };
    setOriginal(null);
    setCompareMode('edited');
    load();
    return () => {
      cancelled = true;
      controller.abort();
      if (frame !== null) cancelAnimationFrame(frame);
      if (image) { image.onload = null; image.src = ''; }
    };
  }, [src]);

  const render = async () => {
    const shown = pictureOf(s.page.els);
    return toPng(toSvg(shown.els, 'none', getComputedStyle(st.stage.current!).color, shown.area), 1);
  };
  const turned = () => s.page.els.some(e => e.kind === 'image' && (e.rotate % 360 !== 0 || e.flip));
  const toggleTools = () => {
    if (onPaint) { render().then(dataUrl).then(url => onPaint(url, turned())); return; }
    if (open) { if (s.tool !== 'hand') lastTool.current = s.tool; s.setTool('hand'); }
    else { setCompareMode('edited'); s.setTool(lastTool.current); }
    setOpen(!open);
  }; 
  const crop = () => { if (!open) setOpen(true); s.setTool(s.tool === 'crop' ? lastTool.current : 'crop'); };
  const turn = (d: 1 | -1) => s.change([pictureId()], e => ({ ...e, rotate: (e.rotate + 90 * d + 360) % 360 }));
  const mirror = (axis: 'x' | 'y') => s.change([pictureId()], e => (axis === 'x' ? { ...e, flip: !e.flip } : { ...e, flip: !e.flip, rotate: (e.rotate + 180) % 360 }));
  const realSize = () => { const { w, h } = board.size(); s.setView(v => zoomAround(v, w / 2, h / 2, 1 / v.z, ZOOM)); };
  const fit = () => { const b = bboxAll(s.page.els.filter(e => e.kind === 'image')); board.fit(b); };
  const save = async () => {
    const blob = await render();
    if (onChange) onChange(await dataUrl(blob)); else download(blob, 'image.png');
  };

  const showComparison = (mode: CompareMode) => {
    if (mode !== 'edited' && open) {
      if (s.tool !== 'hand') lastTool.current = s.tool;
      s.setTool('hand');
      setOpen(false);
    }
    setCompareMode(mode);
  };


  const onKeyDown = (e: KeyboardEvent) => {
    if (typing(e)) return;
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (mod && k === 'z' && !e.shiftKey) { e.preventDefault(); if (!st.undoPen()) s.undo(); }
    else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { e.preventDefault(); if (!st.redoPen()) s.redo(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selected.length) { e.preventDefault(); s.remove(s.selected); }
    else if (e.key === 'Escape') { st.cancel(); s.setSelected([]); }
    else if (e.key === '+' || e.key === '=') board.zoom(1.2);
    else if (e.key === '-') board.zoom(1 / 1.2);
    else if (e.key === '0') fit();
  };

  return (
    <Stack gap={0} w="fill" h="fill" className="vesper-toolkit-image" tabIndex={0} onKeyDown={onKeyDown} {...drop}>
      <Board b={board} pan={false} className="vesper-drawing-paper">
        {st.layer}
        {original && <CompareCurtain mode={compareMode} position={split} onPositionChange={setSplit} original={
          <svg aria-hidden="true"><rect width="100%" height="100%" fill="var(--vesper-bg)" />
            <g transform={`translate(${s.view.x} ${s.view.y}) scale(${s.view.z})`}><ElView el={original} /></g>
          </svg>
        } />}
      </Board>
      {open && (
        <Row gap={1} scroll className="vesper-toolkit-image-edit-row vesper-drawing-bar"
          aria-label={L('studio.d.edit_mode')}>
          <ToolPicker s={s} layout="flyout" />
          <Separator orientation="vertical" />
          <InkPalette s={s} />
          <BrushSettings s={s} />
        </Row>
      )}
      <LightboxBar inline zoom={s.view.z} onPrevious={onPrevious} onNext={onNext}
        mediaIndex={mediaIndex} mediaCount={mediaCount} actions={actions} onZoomOut={() => board.zoom(1 / 1.2)} onZoomIn={() => board.zoom(1.2)} onRealSize={realSize} onFit={fit}
        onGrid={s.toggleGrid} grid={s.grid} onSnap={s.toggleSnap} snap={s.snapOn}
        onUndo={() => { if (!st.undoPen()) s.undo(); }} canUndo={s.canUndo}
        onRedo={() => { if (!st.redoPen()) s.redo(); }} canRedo={s.canRedo}
        onDelete={() => s.remove(s.selected)} canDelete={s.selected.length > 0}
        onCrop={crop} cropActive={s.tool === 'crop'} onRotate={turn} onFlip={mirror}
        onSave={save} saveIcon={onChange ? 'save' : 'download'} saveTitle={onChange ? 'Save changes' : 'Download'} saveDisabled={!!onChange && !s.canUndo}
        onCopy={copyImage} copyDisabled={!original || copying} copyStatus={copyStatus}
        compareMode={compareMode} onCompareMode={showComparison} compareDisabled={!original}
        onTools={toggleTools} toolsActive={open && !onPaint} onClose={onClose} />
    </Stack>
  );
}
