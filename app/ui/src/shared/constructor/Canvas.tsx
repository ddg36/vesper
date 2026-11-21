// The Constructor's canvas: its toolbar (zoom, undo, snap, align, frames,
// clear, code) and the world where blocks sit at their x / y. The world is
// positioned by hand (absolute boxes, scaled): no basic covers a canvas, as
// none covers xterm's host.
import { useRef } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { useState } from 'preact/hooks';
import { startingProps } from '/ui/components/demo_constructor/registry.ts';
import { t } from '../../i18n.ts';
import { type AlignEdge, type Block, type Box, type ConstructorState, FRAMES, newBlock, snap, ZOOM } from './constructor.ts';
import { BlockPreview } from './BlockPreview.tsx';

export const WORLD = { w: 4000, h: 3000 };

const ALIGNS: { edge: AlignEdge; label: string }[] = [
  { edge: 'left', label: 'left' }, { edge: 'hcenter', label: 'hcenter' }, { edge: 'right', label: 'right' },
  { edge: 'top', label: 'top' }, { edge: 'vcenter', label: 'vcenter' }, { edge: 'bottom', label: 'bottom' },
];

type Panel = 'palette' | 'inspector';

function Toolbar({ state, onAlign, onDistribute, onCenter, onCode, onSave, onOpen, onPanel }: {
  state: ConstructorState; onAlign: (edge: AlignEdge) => void; onDistribute: (axis: 'h' | 'v') => void; onCenter: () => void; onCode: () => void; onSave: () => void; onOpen: () => void;
  /** Narrow screens: the side panels open from here. */
  onPanel?: (panel: Panel) => void;
}) {
  const [framesOpen, setFramesOpen] = useState(false);
  const many = state.selected.length;
  return (
    <Row gap={1} scroll className="vesper-constructor-bar">
      {onPanel && <Button iconOnly size="sm" variant="ghost" icon="layers" title={t('studio.c.components')} onClick={() => onPanel('palette')} />}
      {onPanel && <Button iconOnly size="sm" variant="ghost" icon="settings" title={t('studio.c.inspector')} onClick={() => onPanel('inspector')} />}
      <Button iconOnly size="sm" variant="ghost" icon="zoomOut" title={t('studio.c.zoom_out')} onClick={() => state.setZoom(state.zoom / ZOOM.step)} />
      <TypographyMuted>{Math.round(state.zoom * 100)}%</TypographyMuted>
      <Button iconOnly size="sm" variant="ghost" icon="zoomIn" title={t('studio.c.zoom_in')} onClick={() => state.setZoom(state.zoom * ZOOM.step)} />
      <Button iconOnly size="sm" variant="ghost" icon="crosshair" title={t('studio.c.center')} onClick={onCenter} />
      <Separator orientation="vertical" />
      <Button iconOnly size="sm" variant="ghost" icon="undo" title={t('studio.c.undo')} disabled={!state.canUndo} onClick={state.undo} />
      <Button iconOnly size="sm" variant="ghost" icon="redo" title={t('studio.c.redo')} disabled={!state.canRedo} onClick={state.redo} />
      <Separator orientation="vertical" />
      <Toggle size="sm" variant="outline" pressed={state.snapOn} onPressedChange={state.toggleSnap} title={t(state.snapOn ? 'studio.c.snap_on' : 'studio.c.snap_off')}>{t('studio.c.snap')}</Toggle>
      <Separator orientation="vertical" />
      {ALIGNS.map(({ edge, label }) => (
        <Button key={edge} size="sm" variant="ghost" disabled={many < 2} title={t(`studio.c.align.${label}_hint`)} onClick={() => onAlign(edge)}>{t(`studio.c.align.${label}`)}</Button>
      ))}
      <Button size="sm" variant="ghost" disabled={many < 3} title={t('studio.c.dist_h_hint')} onClick={() => onDistribute('h')}>{t('studio.c.dist_h')}</Button>
      <Button size="sm" variant="ghost" disabled={many < 3} title={t('studio.c.dist_v_hint')} onClick={() => onDistribute('v')}>{t('studio.c.dist_v')}</Button>
      <Separator orientation="vertical" />
      <DropdownMenu open={framesOpen} onOpenChange={setFramesOpen}>
        <DropdownMenuTrigger><Button size="sm" variant="ghost" icon="frame" title={t('studio.c.frame_hint')}>{t('studio.c.frame')}</Button></DropdownMenuTrigger>
        <DropdownMenuContent open={framesOpen} closeMenu={() => setFramesOpen(false)}>
          <DropdownMenuLabel>{t('studio.c.frame_hint')}</DropdownMenuLabel>
          {FRAMES.map(f => (
            <DropdownMenuItem key={f.id} icon="frame" onClick={() => {
              const right = Math.max(40, ...state.blocks.filter(b => b.kind === 'frame').map(b => b.x + (b.w ?? 0) + 80));
              state.add({ ...newBlock('frame', right, 40), w: f.w, h: f.h, props: { label: t(`studio.c.frames.${f.id}`) } });
              setFramesOpen(false);
            }}>{t(`studio.c.frames.${f.id}`)} · {f.w}×{f.h}</DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Button size="sm" variant="ghost" icon="trash" disabled={!state.blocks.length} onClick={state.clear}>{t('studio.c.clear')}</Button>
      <Button size="sm" variant="ghost" icon="braces" onClick={onCode}>{t('studio.c.code')}</Button>
      <Separator orientation="vertical" />
      <Button size="sm" variant="ghost" icon="save" disabled={!state.blocks.length} onClick={onSave}>{t('studio.c.save')}</Button>
      <Button size="sm" variant="ghost" icon="folder" onClick={onOpen}>{t('studio.c.open')}</Button>
    </Row>
  );
}

export function Canvas({ state, refs, scroller, onAlign, onDistribute, onCenter, onCode, onSave, onOpen, onPanel }: {
  state: ConstructorState; refs: Map<string, HTMLElement>; scroller: { current: HTMLDivElement | null };
  onAlign: (edge: AlignEdge) => void; onDistribute: (axis: 'h' | 'v') => void; onCenter: () => void; onCode: () => void; onSave: () => void; onOpen: () => void; onPanel?: (panel: Panel) => void;
}) {
  const world = useRef<HTMLDivElement>(null);
  const frames = (): Box[] => state.blocks.filter(b => b.kind === 'frame').map(b => ({ x: b.x, y: b.y, w: b.w ?? 0, h: b.h ?? 0 }));

  // Drag the selection; one history step when the pointer lets go.
  const drag = (e: PointerEvent, block: Block) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const add = e.shiftKey || e.ctrlKey || e.metaKey;
    if (add || !state.selected.includes(block.id)) state.select(block.id, add);
    if (add) return;
    const moving = state.selected.includes(block.id) ? state.selected : [block.id];
    const start = { x: e.clientX, y: e.clientY };
    const from = state.blocks;
    const origin = new Map(from.filter(b => moving.includes(b.id)).map(b => [b.id, { x: b.x, y: b.y }]));
    const others = frames().filter((_, i) => !moving.includes(from.filter(b => b.kind === 'frame')[i].id));
    let last: Record<string, Partial<Block>> = {};
    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - start.x) / state.zoom;
      const dy = (ev.clientY - start.y) / state.zoom;
      const lead = origin.get(block.id)!;
      const to = state.snapOn ? snap(lead.x + dx, lead.y + dy, others) : { x: Math.round(lead.x + dx), y: Math.round(lead.y + dy) };
      last = Object.fromEntries([...origin].map(([id, o]) => [id, { x: o.x + (to.x - lead.x), y: o.y + (to.y - lead.y) }]));
      state.preview(last);
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      if (Object.keys(last).length) state.patch(last, from);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  };

  const drop = (e: DragEvent) => {
    const type = e.dataTransfer?.getData('text/vesper-block');
    if (!type || !world.current) return;
    e.preventDefault();
    const r = world.current.getBoundingClientRect();
    state.add(newBlock(type, Math.round((e.clientX - r.left) / state.zoom), Math.round((e.clientY - r.top) / state.zoom), startingProps(type)));
  };

  return (
    <Stack grow gap={0} className="vesper-constructor-center">
      <Toolbar state={state} onAlign={onAlign} onDistribute={onDistribute} onCenter={onCenter} onCode={onCode} onSave={onSave} onOpen={onOpen} onPanel={onPanel} />
      <Stack as="div" gap={0} grow ref={scroller} className="vesper-uistudio-canvas" style={{ '--vesper-canvas-grid': `${8 * state.zoom}px` }}
        onPointerDown={() => state.select(null)} onDragOver={(e: DragEvent) => e.preventDefault()} onDrop={drop}>
        <div class="vesper-canvas-sizer" style={{ width: `${WORLD.w * state.zoom}px`, height: `${WORLD.h * state.zoom}px` }}>
          <div ref={world} class="vesper-canvas-world" style={{ width: `${WORLD.w}px`, height: `${WORLD.h}px`, transform: `scale(${state.zoom})` }}>
            {state.blocks.map(b => (
              <div key={b.id} ref={el => (el ? refs.set(b.id, el) : refs.delete(b.id))}
                class={['vesper-canvas-block', b.kind === 'frame' && 'is-frame', state.selected.includes(b.id) && 'is-selected'].filter(Boolean).join(' ')}
                style={{ left: `${b.x}px`, top: `${b.y}px`, width: b.w ? `${b.w}px` : undefined, height: b.h ? `${b.h}px` : undefined }}
                onPointerDown={(e: PointerEvent) => drag(e, b)}>
                {b.kind === 'frame'
                  ? <span class="vesper-canvas-frame-label">{String(b.props.label)} · {b.w}×{b.h}</span>
                  : <BlockPreview block={b} />}
              </div>
            ))}
          </div>
        </div>
      </Stack>
    </Stack>
  );
}
