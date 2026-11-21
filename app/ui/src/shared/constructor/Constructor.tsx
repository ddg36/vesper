// Constructor mode: palette and layers on the left, the canvas, the
// inspector on the right. Shortcuts work while the pointer or focus is in it.
import { useRef, useState } from 'preact/hooks';
import { useMediaQuery } from '/ui/components/basics/_shared/useMediaQuery.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from '/ui/components/basics/dialog/Dialog.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { SheetContent } from '/ui/components/basics/sheet/Sheet.tsx';
import { Row, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { CodeView } from '/ui/components/basics/markdown/Markdown.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { METAS, startingProps } from '/ui/components/demo_constructor/registry.ts';
import './constructor.css';
import { t } from '../../i18n.ts';
import { align, type AlignEdge, type Box, distribute, newBlock, toCode, useConstructor } from './constructor.ts';
import { listDesigns, openDesign, saveDesign } from './layouts.ts';
import { Canvas } from './Canvas.tsx';
import { Inspector } from './Inspector.tsx';
import { LeftPanel } from './LeftPanel.tsx';

const typing = (e: KeyboardEvent) => /^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement)?.tagName ?? '');

export function Constructor() {
  const state = useConstructor();
  const refs = useRef(new Map<string, HTMLElement>()).current;
  const scroller = useRef<HTMLDivElement>(null);
  const [code, setCode] = useState(false);
  const [dialog, setDialog] = useState<'save' | 'open' | null>(null);
  const [name, setName] = useState('');
  const [designs, setDesigns] = useState<string[]>([]);
  const [status, setStatus] = useState('');
  // Narrower than the three columns need: palette and inspector slide in.
  const narrow = useMediaQuery('(max-width: 900px)');
  const [sheet, setSheet] = useState<'palette' | 'inspector' | null>(null);

  // Real sizes (a block with auto size is as big as its basic draws it).
  const boxes = (): Record<string, Box> => Object.fromEntries(state.blocks.map(b => {
    const el = refs.get(b.id);
    return [b.id, { x: b.x, y: b.y, w: b.w ?? el?.offsetWidth ?? 0, h: b.h ?? el?.offsetHeight ?? 0 }];
  }));
  // Only what sits on the canvas aligns: a block inside a container flows in it.
  const placed = () => state.selected.filter(id => state.blocks.some(b => b.id === id));
  const onAlign = (edge: AlignEdge) => state.patch(align(boxes(), placed(), edge));
  const onDistribute = (axis: 'h' | 'v') => state.patch(distribute(boxes(), placed(), axis));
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
    state.add(newBlock(type, Math.round(x), Math.round(y), startingProps(type)));
  };

  const closeDialog = () => { setDialog(null); setStatus(''); };
  const save = () => saveDesign(name.trim(), state.blocks).then(
    () => setStatus(t('studio.c.saved', { name: name.trim() })),
    (err: Error) => setStatus(t('studio.c.save_bad', { why: err.message })));
  const open = () => { setStatus(''); setDialog('open'); listDesigns().then(setDesigns, () => setDesigns([])); };
  const openOne = (design: string) => openDesign(design).then(blocks => { state.load(blocks); closeDialog(); }, (err: Error) => setStatus(t('studio.c.save_bad', { why: err.message })));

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
      <Canvas state={state} refs={refs} scroller={scroller} onAlign={onAlign} onDistribute={onDistribute} onCenter={onCenter} onCode={() => setCode(true)} onSave={() => { setStatus(''); setDialog('save'); }} onOpen={open}
        onPanel={narrow ? setSheet : undefined} />
      {!narrow && <Inspector state={state} onAlign={onAlign} />}
      {narrow && sheet === 'palette' && (
        <SheetContent open side="left" className="vesper-constructor-sheet" onOpenChange={() => setSheet(null)}><LeftPanel state={state} onAdd={type => { addHere(type); setSheet(null); }} /></SheetContent>
      )}
      {narrow && sheet === 'inspector' && (
        <SheetContent open side="right" className="vesper-constructor-sheet" onOpenChange={() => setSheet(null)}><Inspector state={state} onAlign={onAlign} /></SheetContent>
      )}
      {dialog === 'save' && (
        <DialogContent open onOpenChange={closeDialog}>
          <DialogHeader><DialogTitle>{t('studio.c.save_title')}</DialogTitle></DialogHeader>
          <Stack gap={2}>
            <Input value={name} placeholder={t('studio.c.save_name')} onInput={(e: any) => setName(e.currentTarget.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
            <TypographyMuted>{t('studio.c.save_hint')}</TypographyMuted>
          </Stack>
          <DialogFooter>
            <TypographyMuted>{status}</TypographyMuted>
            <Button variant="primary" icon="save" disabled={!name.trim()} onClick={save}>{t('studio.c.save')}</Button>
          </DialogFooter>
        </DialogContent>
      )}
      {dialog === 'open' && (
        <DialogContent open onOpenChange={closeDialog}>
          <DialogHeader><DialogTitle>{t('studio.c.open_title')}</DialogTitle></DialogHeader>
          <Stack gap={1}>
            {!designs.length && <TypographyMuted>{t('studio.c.open_empty')}</TypographyMuted>}
            {designs.map(d => <Button key={d} variant="ghost" icon="folder" onClick={() => openOne(d)}>{d}</Button>)}
          </Stack>
          <DialogFooter><TypographyMuted>{status}</TypographyMuted></DialogFooter>
        </DialogContent>
      )}
      {code && (
        <DialogContent open onOpenChange={() => setCode(false)} className="vesper-constructor-code">
          <DialogHeader><DialogTitle>{t('studio.c.code_title')}</DialogTitle></DialogHeader>
          <CodeView lang="tsx" text={toCode(state.blocks, METAS)} />
        </DialogContent>
      )}
    </Row>
  );
}
