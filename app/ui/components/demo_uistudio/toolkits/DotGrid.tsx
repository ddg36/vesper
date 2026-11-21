// The dot grid editor: Aurora's text whiteboard, grown up. Data in as props (the grid is plain
// text), events out; no API calls. The drawing block (ui/src/shared) and the gallery both show it.
import './dotgrid.css';
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Popover, PopoverTrigger, PopoverContent } from '/ui/components/basics/popover/Popover.tsx';
import { GRID_SYMBOL_GROUPS, isGridTextStamp, fitsGridCell } from './gridSymbols.ts';
import { Textarea } from '/ui/components/basics/textarea/Textarea.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { L } from './labels.ts';
import { arrow, blankGrid, bounds, clamp, combine, connect, connected, cropAt, describe, place, erase, fill, fillMask, gridErase, gridWrite, line, eraseStroke, maskRect, maskText, moveMask, patternMask, PIECES, rect, resize, rulerColumns, rulerRows, runs, shade, shiftMask, stamp, texture, TEXTURES, textWithCoordinates, toCells, toGrid, toDotMarkdown, fromDotMarkdown, pasteGrid, writeWrapped, type Brush, type Cells, type Mask, type Pt, type Rect, type Region } from './dotgrid.ts';
import { luminance, toPng } from './export.ts';
import { pictureOf, toSvg, type Page } from './model.ts';

export type DrawArea = { top: number; left: number; rows: number; cols: number };

type Tool = 'text' | 'keys' | 'pen' | 'line' | 'arrow' | 'box' | 'fill' | 'erase';
const TOOLS: [Tool, string][] = [['keys', 'keyboard'], ['text', 'type'], ['pen', 'pencil'], ['line', 'line'], ['arrow', 'arrowRight'], ['box', 'square'], ['fill', 'brush'], ['erase', 'eraser']];
// Characters every monospace font here draws at one cell wide (box lines are
// the 'box' brush: they join where they meet).
const BRUSHES = ['box', '█', '▓', '░', '•', '*', '#', 'o', '+'];
const HISTORY = 100;

/** Aurora's text whiteboard, grown up: type into it, or draw with the mouse
 *  (pen, line, arrow, box, fill, erase) in box lines or a brush character,
 *  or, in keyboard mode, select a region (its dots light up) and press any
 *  key to fill it with that character.
 *  Plain text, so the model reads and edits the drawing as it is. */
const STAMPS_MAX = 24;

/** What a grid keeps beside its cells: saved selections to paste, named regions, and favorite shapes. */
export type GridMeta = { stamps?: string[]; regions?: Region[]; favorites?: string[] };
const FAVORITES_MAX = 8;

export function DotGrid({ grid, onChange, onDraw, meta = {}, onMeta, pages }: {
  grid: string; onChange: (grid: string) => void; onDraw?: (area: DrawArea) => void;
  meta?: GridMeta; onMeta?: (patch: GridMeta) => void;
  /** The block's sketch, if it has one: a picture the grid can be made from. */
  pages?: Page[];
}) {
  const stamps = meta.stamps ?? [], regions = meta.regions ?? [], favorites = meta.favorites ?? [];
  const onStamps = (next: string[]) => onMeta?.({ stamps: next });
  const [tool, setTool] = useState<Tool>('keys');
  const [brush, setBrush] = useState<Brush>('box');
  const [symbolSearch, setSymbolSearch] = useState('');
  const [customSymbol, setCustomSymbol] = useState('');
  const [symbolGroup, setSymbolGroup] = useState('all');
  const [symbolWidths, setSymbolWidths] = useState<{ cell: number; measured: Record<string, number> } | null>(null);
  const [symbolPaletteOpen, setSymbolPaletteOpen] = useState(false);
  const [past, setPast] = useState<string[]>([]);
  const [future, setFuture] = useState<string[]>([]);
  const [preview, setPreview] = useState<string | null>(null);
  const shown = useRef<string | null>(null);
  const lastLocalGrid = useRef(grid);
  const drag = useRef<{ from: Pt; last: Pt; base: Cells; erasing?: boolean; mask?: Mask; how?: 'replace' | 'add' | 'remove' } | null>(null);
  // Keyboard mode: the selected cells (any shape; a and b are the last drag,
  // which gives textures their direction), and where the cells sit to light them.
  const [sel, setSel] = useState<{ mask: Mask; a: Pt; b: Pt } | null>(null);
  const [ramp, setRamp] = useState('');
  const [geo, setGeo] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [coords, setCoords] = useState(false);
  const [status, setStatus] = useState('');
  // The last shape or key that filled a selection: Enter, or the button, does it again on the next one.
  const [last, setLast] = useState<string | null>(null);
  const [regionName, setRegionName] = useState('');
  const [wrapText, setWrapText] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);
  // A remote grid replacement invalidates local undo and any uncommitted preview.
  useEffect(() => {
    if (grid === lastLocalGrid.current) return;
    lastLocalGrid.current = grid;
    drag.current = null;
    shown.current = null;
    setPreview(null);
    setPast([]);
    setFuture([]);
    setSel(null);
  }, [grid]);
  useEffect(() => {
    const textarea = wrapRef.current?.querySelector('textarea');
    if (!textarea) return;
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return;
    ctx.font = getComputedStyle(textarea).font;
    const symbols = [...GRID_SYMBOL_GROUPS.flatMap(group => group.symbols), ...favorites, customSymbol];
    const measured: Record<string, number> = {};
    for (const ch of new Set(symbols.flatMap(value => Array.from(value)))) measured[ch] = ctx.measureText(ch).width;
    setSymbolWidths({ cell: ctx.measureText('0').width, measured });
  }, [symbolPaletteOpen, favorites.join(''), customSymbol]);
  const glyphFits = (value: string) => symbolWidths !== null && fitsGridCell(value, symbolWidths.cell, ch => symbolWidths.measured[ch] ?? Infinity);

  const note = useRef<ReturnType<typeof setTimeout>>();
  const flash = (text: string) => { setStatus(text); clearTimeout(note.current); note.current = setTimeout(() => setStatus(''), 2500); };
  const commit = (next: string) => {
    if (next === grid) return;
    lastLocalGrid.current = next;
    setPast(p => [...p, grid].slice(-HISTORY));
    setFuture([]);
    onChange(next);
  };
  const undo = () => { if (!past.length) return; const next = past[past.length - 1]; lastLocalGrid.current = next; setFuture(f => [grid, ...f]); setPast(p => p.slice(0, -1)); onChange(next); };
  const redo = () => { if (!future.length) return; const next = future[0]; lastLocalGrid.current = next; setPast(p => [...p, grid]); setFuture(f => f.slice(1)); onChange(next); };
  const show = (next: string | null) => { shown.current = next; setPreview(next); };
  const put = (el: HTMLTextAreaElement, next: string, at: number) => {
    commit(next);
    el.value = next;
    el.setSelectionRange(at, at);
  };
  // A cell's size and where the first one starts, from the textarea's own font.
  const measure = (el: HTMLTextAreaElement) => {
    const cs = getComputedStyle(el), ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = cs.font;
    const w = ctx.measureText('00000000000000000000').width / 20;
    return { w, h: parseFloat(cs.lineHeight) || w * 2, x: parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth), y: parseFloat(cs.paddingTop) + parseFloat(cs.borderTopWidth) };
  };
  // The cell under the pointer.
  const cellAt = (e: PointerEvent): Pt => {
    const el = e.currentTarget as HTMLTextAreaElement, m = measure(el), box = el.getBoundingClientRect();
    return clamp(toCells(grid), { r: Math.floor((e.clientY - box.top - m.y + el.scrollTop) / m.h), c: Math.floor((e.clientX - box.left - m.x + el.scrollLeft) / m.w) });
  };
  const ink = brush === 'box' ? '█' : brush;
  // The smallest named region holding a cell.
  const regionAt = (p: Pt): Rect | undefined => regions
    .filter(r => p.r >= r.top && p.r < r.top + r.rows && p.c >= r.left && p.c < r.left + r.cols)
    .sort((x, y) => x.rows * x.cols - y.rows * y.cols)[0];
  const shape = (base: Cells, a: Pt, b: Pt) => {
    // An arrow dragged from one named region into another runs between their facing sides.
    if (tool === 'arrow') {
      const from = regionAt(a), to = regionAt(b);
      const joined = from && to && from !== to ? connect(base, from, to) : null;
      if (joined) return joined;
    }
    return tool === 'line' ? line(base, a, b, brush) : tool === 'arrow' ? arrow(base, a, b, brush) : tool === 'box' ? rect(base, a, b, brush) : erase(base, a, b);
  };
  const rows = grid.split('\n'), columns = rows[0]?.length ?? 48;
  const cells = () => toCells(grid);
  const apply = (next: Cells) => commit(toGrid(next));
  const box = sel && bounds(sel.mask);
  const pick = (mask: Mask, a: Pt, b: Pt) => setSel(mask.size ? { mask, a, b } : null);
  // Select mode: a shape fills the selection with itself; the box lines draw its outline.
  const shapeSelection = (shape: string) => {
    if (!sel || !box) return;
    setLast(shape);
    apply(shape === 'box' ? rect(cells(), { r: box.top, c: box.left }, { r: box.bottom, c: box.right }, 'box') : Array.from(shape).length > 1 ? place(cells(), shape, box.top, box.left) : fillMask(cells(), sel.mask, shape));
  };
  const wholeRows = () => sel && box && pick(maskRect({ r: box.top, c: 0 }, { r: box.bottom, c: columns - 1 }), sel.a, sel.b);
  const wholeColumns = () => sel && box && pick(maskRect({ r: 0, c: box.left }, { r: rows.length - 1, c: box.right }), sel.a, sel.b);
  // The selection's rectangle, turned the way the last drag went: a texture starts where it did.
  const ends = (): [Pt, Pt] => {
    const down = sel!.b.r >= sel!.a.r, right = sel!.b.c >= sel!.a.c;
    return [{ r: down ? box!.top : box!.bottom, c: right ? box!.left : box!.right }, { r: down ? box!.bottom : box!.top, c: right ? box!.right : box!.left }];
  };
  // Arrows move the selection; with Shift it grows that way; with Alt it carries what it holds.
  const nudge = (key: string, grow: boolean, carry: boolean) => {
    if (!sel) return;
    const [dr, dc] = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, number[]>)[key];
    const all = cells(), moved = shiftMask(all, sel.mask, dr, dc);
    if (grow) return pick(combine(sel.mask, moved, 'add'), sel.a, sel.b);
    if (carry) apply(moveMask(all, sel.mask, dr, dc));
    pick(moved, { r: sel.a.r + dr, c: sel.a.c + dc }, { r: sel.b.r + dr, c: sel.b.c + dc });
  };
  const size = (r: number, c: number) => commit(toGrid(resize(toCells(grid), Math.max(4, Math.min(80, r || 4)), Math.max(8, Math.min(160, c || 8)))));
  const repeat = () => last && shapeSelection(last);
  // Report the real grid height, not a cropped preview; a blank drawing copies nothing.
  const copy = async (text: string | null) => {
    if (!text || !cropAt(grid, 0)) return flash(L('scratchpad.grid_nothing'));
    const rowsCopied = rows.length;
    try { await navigator.clipboard.writeText(text); flash(L('scratchpad.grid_copied', { n: rowsCopied })); } catch { /* the clipboard said no */ }
  };
  const copyStructure = () => copy(cropAt(grid, 0) ? '```json\n' + JSON.stringify(describe(grid, regions), null, 2) + '\n```' : null);
  // A picture becomes the whole grid, shaded: the darker a cell, the fuller its character.
  const importPicture = async (blob: Blob | null) => {
    if (!blob) return flash(L('scratchpad.grid_no_image'));
    commit(shade(await luminance(blob, rows.length, columns)).join('\n'));
    flash(L('scratchpad.grid_converted', { n: rows.length }));
  };
  const fromSketch = async () => {
    const els = (pages ?? []).flatMap(page => page.els ?? []);
    if (!els.length) return flash(L('scratchpad.grid_nothing'));
    importPicture(await toPng(toSvg(pictureOf(els).els, '#ffffff', '#000000'), 1));
  };
  const fromClipboard = async () => {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find(t => t.startsWith('image/'));
        if (type) return importPicture(await item.getType(type));
      }
    } catch { /* no permission, or nothing readable */ }
    flash(L('scratchpad.grid_no_image'));
  };
  // Where the cells sit, to light a selection that did not come from a drag (a named region).
  const lightUp = () => {
    const el = wrapRef.current?.querySelector('textarea');
    if (el) { const m = measure(el); setGeo({ ...m, x: el.offsetLeft + m.x, y: el.offsetTop + m.y }); }
  };
  const selectRegion = (r: Region) => {
    lightUp();
    pick(maskRect({ r: r.top, c: r.left }, { r: r.top + r.rows - 1, c: r.left + r.cols - 1 }), { r: r.top, c: r.left }, { r: r.top + r.rows - 1, c: r.left + r.cols - 1 });
  };
  const saveRegion = () => {
    const name = regionName.trim();
    if (!box || !name) return;
    onMeta?.({ regions: [...regions.filter(r => r.name !== name), { name, top: box.top, left: box.left, rows: box.bottom - box.top + 1, cols: box.right - box.left + 1 }] });
    setRegionName('');
  };
  const placePiece = (art: string) => apply(place(cells(), art, box?.top ?? 0, box?.left ?? 0));
  return (
    <Stack gap={1}>
      <Row gap={2} wrap>
        <ToggleGroup value={tool} onValueChange={(v: Tool | null) => { if (v) { setTool(v); setSel(null); show(null); drag.current = null; } }}>
          {TOOLS.map(([id, icon]) => <ToggleGroupItem key={id} value={id} icon={icon} title={L(`scratchpad.grid_tool_${id}`)}>{L(`scratchpad.grid_tool_${id}`)}</ToggleGroupItem>)}
        </ToggleGroup>
        {/* Always there (off while typing, erasing, or selecting nothing): the grid below never jumps.
            Selecting, it shows no pressed shape, so a click always fills; drawing, it picks the brush. */}
        <ToggleGroup value={tool === 'keys' ? null : brush} disabled={tool === 'text' || tool === 'erase' || (tool === 'keys' && !sel)}
          onValueChange={(v: string | null) => v && (tool === 'keys' ? shapeSelection(v) : setBrush(v))}>
            {[...BRUSHES, ...favorites.filter(f => !BRUSHES.includes(f))].map(b => <ToggleGroupItem key={b} value={b} title={b === 'box' ? L('scratchpad.grid_brush_box') : b}><span class="vesper-grid-brush">{b === 'box' ? '┌─┐' : b}</span></ToggleGroupItem>)}
        </ToggleGroup>
        <Popover open={symbolPaletteOpen} onOpenChange={setSymbolPaletteOpen}>
          <PopoverTrigger>
            <Button size="sm" variant="outline" icon="grid" title={L('scratchpad.grid_symbols')}>{L('scratchpad.grid_symbols')}</Button>
          </PopoverTrigger>
          <PopoverContent className="vesper-grid-symbol-panel">
            <Input value={symbolSearch} placeholder={L('scratchpad.grid_symbol_search')} aria-label={L('scratchpad.grid_symbol_search')}
              onInput={(e: any) => setSymbolSearch(e.currentTarget.value)} />
            <div class="vesper-grid-symbol-tabs">
              <Button size="sm" variant={symbolGroup === 'all' ? 'secondary' : 'ghost'} onClick={() => setSymbolGroup('all')}>{L('scratchpad.grid_group_all')}</Button>
              <Button size="sm" variant={symbolGroup === 'custom' ? 'secondary' : 'ghost'} onClick={() => setSymbolGroup('custom')}>{L('scratchpad.grid_group_custom')}</Button>
              {GRID_SYMBOL_GROUPS.map(group => <Button key={group.id} size="sm" variant={symbolGroup === group.id ? 'secondary' : 'ghost'}
                onClick={() => setSymbolGroup(group.id)}>{L(`scratchpad.grid_group_${group.id}`)}</Button>)}
            </div>
            {(symbolGroup === 'all' || symbolGroup === 'custom') && <section class="vesper-grid-custom">
              <strong>{L('scratchpad.grid_group_custom')}</strong>
              <div class="vesper-grid-custom-entry">
                <Input value={customSymbol} maxLength={12} placeholder={L('scratchpad.grid_custom_hint')}
                  aria-label={L('scratchpad.grid_group_custom')} onInput={(e: any) => setCustomSymbol(e.currentTarget.value)} />
                <Button size="sm" disabled={!isGridTextStamp(customSymbol) || !glyphFits(customSymbol)} onClick={() => {
                  if (!glyphFits(customSymbol)) return;
                  if (tool === 'keys' && sel) shapeSelection(customSymbol);
                  else { setBrush(customSymbol); if (Array.from(customSymbol).length > 1 || tool === 'text' || tool === 'erase') setTool('pen'); }
                  onMeta?.({ favorites: [...favorites.filter(f => f !== customSymbol), customSymbol].slice(-FAVORITES_MAX) });
                  setSymbolPaletteOpen(false);
                }}>{L('scratchpad.grid_custom_add')}</Button>
              </div>
              <div class="vesper-grid-symbol-list">
                {favorites.filter(glyphFits).map(ch => <Button key={ch} size="sm" variant="ghost" title={ch} onClick={() => {
                  if (tool === 'keys' && sel) shapeSelection(ch); else { setBrush(ch); if (Array.from(ch).length > 1 || tool === 'text' || tool === 'erase') setTool('pen'); }
                  setSymbolPaletteOpen(false);
                }}>{ch}</Button>)}
              </div>
              <TypographyMuted>{L('scratchpad.grid_custom_limit')}</TypographyMuted>
            </section>}
            <div class="vesper-grid-symbol-groups">
              {GRID_SYMBOL_GROUPS.filter(group => symbolGroup === 'all' || symbolGroup === group.id).map(group => {
                const symbols = group.symbols.filter(ch => glyphFits(ch) && (!symbolSearch.trim() || ch.includes(symbolSearch.trim()) || L(`scratchpad.grid_group_${group.id}`).toLowerCase().includes(symbolSearch.trim().toLowerCase())));
                if (!symbols.length) return null;
                return <section key={group.id}>
                  <strong>{L(`scratchpad.grid_group_${group.id}`)}</strong>
                  <div class="vesper-grid-symbol-list">
                    {symbols.map(ch => <Button key={ch} size="sm" variant={brush === ch ? 'secondary' : 'ghost'} title={ch}
                      onClick={() => { if (tool === 'keys' && sel) shapeSelection(ch); else { setBrush(ch); if (Array.from(ch).length > 1 || tool === 'text' || tool === 'erase') setTool('pen'); } setSymbolPaletteOpen(false); }}>{ch}</Button>)}
                  </div>
                </section>;
              })}
            </div>
            <TypographyMuted>{L('scratchpad.grid_emoji_note')}</TypographyMuted>
          </PopoverContent>
        </Popover>
      </Row>
      {/* One line whatever the tool (all of it on hover): the grid below never jumps. */}
      <span class="vesper-grid-hint" title={L(`scratchpad.grid_hint_${tool}`)}><TypographyMuted>{L(`scratchpad.grid_hint_${tool}`)}</TypographyMuted></span>
      <Stack overflow="scroll-x">
        <div class={`vesper-grid-wrap${coords ? ' is-ruled' : ''}`} ref={wrapRef}>
        {coords && <pre class="vesper-grid-ruler-top" aria-hidden="true">{rulerColumns(columns).join('\n')}</pre>}
        {coords && <pre class="vesper-grid-ruler-left" aria-hidden="true">{rulerRows(rows.length).join('\n')}</pre>}
        <Textarea variant="grid" value={preview ?? grid} spellcheck={false} aria-label={L('scratchpad.drawing_grid')}
          rows={rows.length} cols={columns} style={{ '--grid-cols': columns, '--grid-rows': rows.length }} readOnly={tool !== 'text'} className={tool !== 'text' ? 'is-drawing' : ''}
          onPointerDown={(e: PointerEvent) => {
            if (tool === 'text' || e.button !== 0) return;
            e.preventDefault();
            const el = e.currentTarget as HTMLTextAreaElement;
            el.focus({ preventScroll: true });
            el.setPointerCapture(e.pointerId);
            const p = cellAt(e), base = toCells(grid);
            if (tool === 'keys') {
              // Focused, so the keys that fill, move or copy the selection reach it.
              el.focus({ preventScroll: true });
              const m = measure(el), at = clamp(base, p);
              setGeo({ ...m, x: el.offsetLeft + m.x, y: el.offsetTop + m.y });
              // Shift adds this drag to the selection, Ctrl takes it away.
              const how = e.ctrlKey || e.metaKey ? 'remove' : e.shiftKey ? 'add' : 'replace';
              drag.current = { from: at, last: at, base, mask: sel?.mask ?? new Set(), how };
              return pick(combine(drag.current.mask!, maskRect(at, at), how), at, at);
            }
            if (tool === 'fill') { commit(toGrid(fill(base, p, Array.from(ink)[0] ?? ' '))); return; }
            const erasing = tool === 'pen' && (e.ctrlKey || e.metaKey);
            const first = tool === 'pen' ? (erasing ? eraseStroke(base, p, p) : stamp(base, p, p, brush)) : shape(base, p, p);
            drag.current = { from: p, last: p, base: tool === 'pen' ? first : base, erasing };
            show(toGrid(first));
          }}
          onPointerMove={(e: PointerEvent) => {
            const d = drag.current;
            if (!d) return;
            const p = cellAt(e);
            if (tool === 'keys') { const to = clamp(d.base, p); return pick(combine(d.mask!, maskRect(d.from, to), d.how!), d.from, to); }
            if (tool === 'pen') { d.base = d.erasing ? eraseStroke(d.base, d.last, p) : stamp(d.base, d.last, p, brush); d.last = p; show(toGrid(d.base)); }
            else show(toGrid(shape(d.base, d.from, p)));
          }}
          onDblClick={(e: MouseEvent) => {
            if (tool !== 'keys') return;
            // The magic wand: what is connected and holds the same; Shift adds it, Ctrl takes it away.
            const p = clamp(cells(), cellAt(e as PointerEvent));
            const how = e.ctrlKey || e.metaKey ? 'remove' : e.shiftKey ? 'add' : 'replace';
            pick(combine(how === 'replace' ? new Set() : sel?.mask ?? new Set(), connected(cells(), p), how), p, p);
          }}
          onPointerUp={() => {
            if (!drag.current) return;
            drag.current = null;
            if (shown.current !== null) commit(shown.current);
            show(null);
          }}
          onPointerCancel={() => { drag.current = null; show(null); }}
          onLostPointerCapture={() => {
            if (!drag.current) return;
            drag.current = null;
            if (shown.current !== null) commit(shown.current);
            show(null);
          }}
          onKeyDown={(e: KeyboardEvent) => {
            const el = e.currentTarget as HTMLTextAreaElement;
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.stopPropagation(); return e.shiftKey ? redo() : undo(); }
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); e.stopPropagation(); return redo(); }
            if (tool === 'keys' && sel) {
              const key = e.key, mod = e.ctrlKey || e.metaKey;
              if (key === 'Escape') return setSel(null);
              if (key === ' ' && e.shiftKey) { e.preventDefault(); return wholeRows(); }
              if (key === ' ' && mod) { e.preventDefault(); return wholeColumns(); }
              if (key.startsWith('Arrow')) { e.preventDefault(); return nudge(key, e.shiftKey, e.altKey); }
              if (mod && key.toLowerCase() === 'c') { e.preventDefault(); navigator.clipboard?.writeText(toDotMarkdown(maskText(cells(), sel.mask)) ?? '').catch(() => {}); return; }
              if (key === 'Backspace' || key === 'Delete') { e.preventDefault(); return apply(fillMask(cells(), sel.mask, ' ')); }
              // Any other key fills the whole selection with itself, and it stays selected.
              if (key.length === 1 && !mod && !e.altKey) { e.preventDefault(); setLast(key); return apply(fillMask(cells(), sel.mask, key)); }
              if (key === 'Enter' && last) { e.preventDefault(); return repeat(); }
              return;
            }
            if (tool !== 'text') return;
            const { selectionStart: s, selectionEnd: f } = el;
            if (e.key === 'Backspace' || e.key === 'Delete') {
              e.preventDefault();
              const [from, to] = s !== f ? [s, f] : e.key === 'Backspace' ? [Math.max(0, s - 1), s] : [s, s + 1];
              put(el, gridErase(grid, from, to), e.key === 'Backspace' && s === f ? from : s);
            } else if (e.key === 'Enter' || e.key === 'Tab') e.preventDefault();
            else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
              e.preventDefault();
              const w = gridWrite(gridErase(grid, s, f), s, e.key);
              put(el, w.grid, w.at);
            }
          }}
          onPaste={(e: ClipboardEvent) => {
            e.preventDefault();
            const el = e.currentTarget as HTMLTextAreaElement;
            const clipboard = e.clipboardData?.getData('text') ?? '';
            const asDrawing = fromDotMarkdown(clipboard);
            if (asDrawing !== null) {
              const next = pasteGrid(grid, el.selectionStart, asDrawing);
              put(el, next, el.selectionStart);
            } else {
              const w = gridWrite(grid, el.selectionStart, clipboard);
              put(el, w.grid, w.at);
            }
          }} />
        {sel && geo && runs(sel.mask).map(run => (
          <div key={`${run.r},${run.c}`} class="vesper-grid-sel" aria-hidden="true" style={{
            left: `${geo.x + run.c * geo.w}px`, top: `${geo.y + run.r * geo.h}px`,
            width: `${run.n * geo.w}px`, height: `${geo.h}px`, backgroundSize: `${geo.w}px ${geo.h}px`,
          }} />
        ))}
        </div>
      </Stack>
      <Row gap={1} wrap>
        <Button size="sm" variant="ghost" icon="undo" disabled={!past.length} onClick={undo}>{L('scratchpad.undo')}</Button>
        <Button size="sm" variant="ghost" icon="redo" disabled={!future.length} onClick={redo}>{L('scratchpad.redo')}</Button>
        <Button size="sm" variant="ghost" icon="copy" onClick={() => copy(toDotMarkdown(grid))}>{L('scratchpad.grid_copy')}</Button>
        <Button size="sm" variant="ghost" icon="crosshair" onClick={() => copy(textWithCoordinates(grid, regions))}>{L('scratchpad.grid_copy_coords')}</Button>
        <Button size="sm" variant="ghost" icon="braces" onClick={copyStructure}>{L('scratchpad.grid_copy_structure')}</Button>
        <Button size="sm" variant="ghost" icon="trash" onClick={() => commit(blankGrid(rows.length, columns))}>{L('scratchpad.drawing_clear')}</Button>
        <Button size="sm" variant="ghost" icon="layers" active={coords} title={L('scratchpad.grid_coords_hint')} onClick={() => setCoords(!coords)}>{L('scratchpad.grid_coords')}</Button>
        {pages?.some(page => page.els?.length) && <Button size="sm" variant="ghost" icon="image" onClick={fromSketch}>{L('scratchpad.grid_from_sketch')}</Button>}
        <Button size="sm" variant="ghost" icon="upload" onClick={fromClipboard}>{L('scratchpad.grid_from_image')}</Button>
        <TypographyMuted role="status" aria-live="polite">{status}</TypographyMuted>
        {tool === 'keys' && sel && box && <>
          <Button size="sm" variant="ghost" icon="minus" onClick={wholeRows}>{L('scratchpad.grid_sel_row')}</Button>
          <Button size="sm" variant="ghost" icon="menu" onClick={wholeColumns}>{L('scratchpad.grid_sel_col')}</Button>
          <Button size="sm" variant="ghost" icon="square" onClick={() => apply(rect(cells(), { r: box.top, c: box.left }, { r: box.bottom, c: box.right }, 'box'))}>{L('scratchpad.grid_sel_box')}</Button>
          <TypographyMuted>{L('scratchpad.grid_sel_size', { n: sel.mask.size })}</TypographyMuted>
          {last && <Button size="sm" variant="ghost" icon="wand" title={L('scratchpad.grid_repeat')} onClick={repeat}>{last === 'box' ? '┌─┐' : last}</Button>}
          {last && last !== 'box' && Array.from(last).length === 1 && !BRUSHES.includes(last) && !favorites.includes(last) && (
            <Button iconOnly size="sm" variant="ghost" icon="star" title={L('scratchpad.grid_favorite')} onClick={() => onMeta?.({ favorites: [...favorites, last].slice(-FAVORITES_MAX) })} />
          )}
        </>}
        {tool === 'keys' && favorites.length > 0 && <Button size="sm" variant="ghost" icon="close" title={L('scratchpad.grid_favorites_clear')} onClick={() => onMeta?.({ favorites: [] })}>{favorites.join('')}</Button>}
        <Spacer />
        {/* One piece: the two sizes never part, whatever the toolbar fills with. */}
        <Row gap={1}>
          <Input type="number" size="sm" min={4} max={80} value={rows.length} aria-label={L('scratchpad.grid_rows')} title={L('scratchpad.grid_rows')} className="vesper-grid-size"
            onChange={(e: any) => size(Number(e.currentTarget.value), columns)} />
          <TypographyMuted>×</TypographyMuted>
          <Input type="number" size="sm" min={8} max={160} value={columns} aria-label={L('scratchpad.grid_cols')} title={L('scratchpad.grid_cols')} className="vesper-grid-size"
            onChange={(e: any) => size(rows.length, Number(e.currentTarget.value))} />
        </Row>
      </Row>
      {tool === 'keys' && sel && box && (
        <Row gap={1} wrap>
          {TEXTURES.map(k => <Button key={k} size="sm" variant="outline" onClick={() => { const [a, b] = ends(); apply(texture(cells(), a, b, k, ramp, sel.mask)); }}>{L(`scratchpad.grid_tex_${k}`)}</Button>)}
          <Input size="sm" className="vesper-grid-ramp" value={ramp} placeholder={L('scratchpad.grid_pattern')} title={L('scratchpad.grid_pattern_hint')} aria-label={L('scratchpad.grid_pattern')}
            onInput={(e: any) => setRamp(e.currentTarget.value)}
            onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); apply(patternMask(cells(), sel.mask, ramp)); } }} />
          <Input size="sm" className="vesper-grid-text" value={wrapText} placeholder={L('scratchpad.grid_wrap')} title={L('scratchpad.grid_wrap')} aria-label={L('scratchpad.grid_wrap')}
            onInput={(e: any) => setWrapText(e.currentTarget.value)}
            onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); apply(writeWrapped(cells(), box, wrapText)); } }} />
          <Button size="sm" variant="ghost" icon="bookmark" onClick={() => onStamps([...stamps, maskText(cells(), sel.mask)].slice(-STAMPS_MAX))}>{L('scratchpad.grid_stamp_save')}</Button>
          {onDraw && <Button size="sm" variant="ghost" icon="sparkles" onClick={() => onDraw({ top: box.top, left: box.left, rows: box.bottom - box.top + 1, cols: box.right - box.left + 1 })}>{L('scratchpad.grid_ai')}</Button>}
        </Row>
      )}
      {tool === 'keys' && (regions.length > 0 || (sel && box)) && (
        <Row gap={1} wrap>
          <TypographyMuted>{L('scratchpad.grid_regions')}</TypographyMuted>
          {regions.map(r => (
            <Row key={r.name} gap={0}>
              <Button size="sm" variant="outline" title={`${r.name}: ${r.top},${r.left} ${r.rows}×${r.cols}`} onClick={() => selectRegion(r)}>{r.name}</Button>
              <Button iconOnly size="sm" variant="ghost" icon="close" title={L('scratchpad.grid_region_remove')} onClick={() => onMeta?.({ regions: regions.filter(x => x.name !== r.name) })} />
            </Row>
          ))}
          {sel && box && <>
            <Input size="sm" className="vesper-grid-text" value={regionName} placeholder={L('scratchpad.grid_region_name')} aria-label={L('scratchpad.grid_region_name')}
              onInput={(e: any) => setRegionName(e.currentTarget.value)} onKeyDown={(e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); saveRegion(); } }} />
            <Button size="sm" variant="ghost" icon="tag" disabled={!regionName.trim()} onClick={saveRegion}>{L('scratchpad.grid_region_save')}</Button>
          </>}
        </Row>
      )}
      {tool === 'keys' && (
        <Row gap={1} wrap>
          <TypographyMuted>{L('scratchpad.grid_pieces')}</TypographyMuted>
          {PIECES.map(([id, art]) => <Button key={id} size="sm" variant="outline" title={art} onClick={() => placePiece(art)}>{L(`scratchpad.grid_piece_${id}`)}</Button>)}
        </Row>
      )}
      {tool === 'keys' && stamps.length > 0 && (
        <Row gap={1} wrap>
          <TypographyMuted>{L('scratchpad.grid_stamps')}</TypographyMuted>
          {stamps.map((s, i) => (
            <Row key={i} gap={0}>
              <Button size="sm" variant="outline" className="vesper-grid-stamp" title={s} disabled={!sel}
                onClick={() => sel && box && apply(place(cells(), s, box.top, box.left))}>{s.split('\n').map(r => r.trim()).find(Boolean)?.slice(0, 8) || '▢'}</Button>
              <Button iconOnly size="sm" variant="ghost" icon="close" title={L('scratchpad.grid_stamp_remove')} onClick={() => onStamps(stamps.filter((_, j) => j !== i))} />
            </Row>
          ))}
        </Row>
      )}
    </Stack>
  );
}
