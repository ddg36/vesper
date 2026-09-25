// Constructor mode: palette and layers on the left, the canvas, the
// inspector on the right. Shortcuts work while the pointer or focus is in it.
import { useRef, useState } from 'preact/hooks';
import { useMediaQuery } from '/ui/components/basics/_shared/useMediaQuery.tsx';
import { DialogContent, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { SheetContent } from '/ui/components/basics/sheet/Sheet.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { t } from '../../../../i18n';
import { align, type AlignEdge, type Box, distribute, newBlock, toCode, useConstructor } from '../../scripts/constructor';
import { Canvas } from './Canvas';
import { Inspector } from './Inspector';
import { LeftPanel } from './LeftPanel';

const typing = (e: KeyboardEvent) => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');

export function Constructor() {
  const state = useConstructor();
  const refs = useRef(new Map<string, HTMLElement>()).current;
  const scroller = useRef<HTMLDivElement>(null);
  const [code, setCode] = useState(false);
  // Narrower than the three columns need: palette and inspector slide in.
  const narrow = useMediaQuery('(max-width: 900px)');
  const [sheet, setSheet] = useState<'palette' | 'inspector' | null>(null);

  // Real sizes (a block with auto size is as big as its basic draws it).
  const boxes = (): Record<string, Box> => Object.fromEntries(state.blocks.map(b => {
    const el = refs.get(b.id);
    return [b.id, { x: b.x, y: b.y, w: b.w ?? el?.offsetWidth ?? 0, h: b.h ?? el?.offsetHeight ?? 0 }];
  }));
  const onAlign = (edge: AlignEdge) => state.patch(align(boxes(), state.selected, edge));
  const onDistribute = (axis: 'h' | 'v') => state.patch(distribute(boxes(), state.selected, axis));
  const onCenter = () => {
    const el = scroller.current;
    if (!el || !state.blocks.length) return;
    const b = Object.values(boxes());
    const cx = (Math.min(...b.map(x => x.x)) + Math.max(...b.map(x => x.x + x.w))) / 2;
    const cy = (Math.min(...b.map(x => x.y)) + Math.max(...b.map(x => x.y + x.h))) / 2;
    el.scrollTo({ left: cx * state.zoom - el.clientWidth / 2, top: cy * state.zoom - el.clientHeight / 2, behavior: 'smooth' });
  };
  // A palette click drops the block in the middle of what is on screen.
  const addHere = (type: string) => {
    const el = scroller.current;
    const x = el ? (el.scrollLeft + el.clientWidth / 2) / state.zoom : 200;
    const y = el ? (el.scrollTop + el.clientHeight / 2) / state.zoom : 200;
    state.add(newBlock(type, Math.round(x), Math.round(y)));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (typing(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); state.undo(); }
    else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); state.redo(); }
    else if (mod && e.key.toLowerCase() === 'd' && state.selected.length) { e.preventDefault(); state.duplicate(state.selected); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected.length) { e.preventDefault(); state.remove(state.selected); }
    else if (e.key === 'Escape') state.select(null);
  };

  return (
    <Row gap={0} align="stretch" grow className="vesper-constructor" tabIndex={0} onKeyDown={onKeyDown}>
      {!narrow && <LeftPanel state={state} onAdd={addHere} />}
      <Canvas state={state} refs={refs} scroller={scroller} onAlign={onAlign} onDistribute={onDistribute} onCenter={onCenter} onCode={() => setCode(true)}
        onPanel={narrow ? setSheet : undefined} />
      {!narrow && <Inspector state={state} onAlign={onAlign} />}
      {narrow && sheet === 'palette' && (
        <SheetContent open side="left" onOpenChange={() => setSheet(null)}><LeftPanel state={state} onAdd={type => { addHere(type); setSheet(null); }} /></SheetContent>
      )}
      {narrow && sheet === 'inspector' && (
        <SheetContent open side="right" onOpenChange={() => setSheet(null)}><Inspector state={state} onAlign={onAlign} /></SheetContent>
      )}
      {code && (
        <DialogContent open onOpenChange={() => setCode(false)} className="vesper-constructor-code">
          <DialogHeader><DialogTitle>{t('studio.c.code_title')}</DialogTitle></DialogHeader>
          <CodeView lang="tsx" text={toCode(state.blocks)} />
        </DialogContent>
      )}
    </Row>
  );
}
