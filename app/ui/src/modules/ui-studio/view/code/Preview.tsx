// The preview side of Code: the page with the blueprint (the dev server
// applies its edits in memory), at a width, alone or next to the original
// (side by side, or a curtain swiped across), or at two widths. "Pick"
// turns a click on the page into its line of code; "Layers" is the page's
// real component tree. Frames are raw <iframe>s scaled to fit their room.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { Input } from '/ui/components/basics/input/Input.tsx';
import { Item, ItemContent, ItemDescription, ItemTitle } from '/ui/components/basics/item/Item.tsx';
import { Row, Spacer, Stack } from '/ui/components/basics/layout/Layout.tsx';
import { NativeSelect } from '/ui/components/basics/native-select/NativeSelect.tsx';
import { Separator } from '/ui/components/basics/separator/Separator.tsx';
import { Slider } from '/ui/components/basics/slider/Slider.tsx';
import { Toggle } from '/ui/components/basics/toggle/Toggle.tsx';
import { ToggleGroup, ToggleGroupItem } from '/ui/components/basics/toggle-group/ToggleGroup.tsx';
import { TypographyMuted } from '/ui/components/basics/typography/Typography.tsx';
import { t } from '../../../../i18n';
import { usePlace } from '../../../../place';
import { type CodeState, type Compare, slug, WIDTHS, type Width, withBlueprint, withQuery } from '../../scripts/code';
import { codeOf, type Layer, pick, type Picked, readTree, relativeTo, type Source, visible } from '../../scripts/inspect';
import { inspectComputedCss, type CssRuntimeSnapshot } from '/ui/components/demo_uistudio/css-inspector/runtime.ts';

type Box = { x: number; y: number; w: number; h: number; label: string };
type Frame = HTMLIFrameElement | null;

function useRoom() {
  const ref = useRef<HTMLElement>(null);
  const [room, setRoom] = useState({ w: 800, h: 600 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const seen = new ResizeObserver(([e]) => setRoom({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return [ref, room] as const;
}

const px = (w: Width, room: number) => (w === 'fill' ? room : w);

/** One page at `width` px, scaled down whole when the room is narrower. */
function Screen({ src, width, room, label, frame, box, clip, under }: {
  src: string; width: number; room: { w: number; h: number }; label?: string; frame?: (el: Frame) => void; box?: Box | null; clip?: number; under?: string;
}) {
  const scale = Math.min(1, room.w / width);
  const style = { width: `${width}px`, height: `${room.h / scale}px`, transform: `scale(${scale})` };
  return (
    <Stack gap={1} w={Math.round(width * scale)} h="fill">
      {label && <Row gap={1}><Badge variant="outline">{label}</Badge><TypographyMuted>{width}px{scale < 1 ? ` · ${Math.round(scale * 100)}%` : ''}</TypographyMuted></Row>}
      <div class="vesper-code-screen" style={{ height: `${room.h - (label ? 28 : 0)}px` }}>
        {under && <iframe src={under} title={t('studio.k.original')} class="vesper-code-frame" style={style} />}
        <iframe ref={frame} src={src} title={label ?? t('studio.k.preview')} class="vesper-code-frame"
          style={{ ...style, ...(clip === undefined ? {} : { clipPath: `inset(0 0 0 ${clip}%)` }) }} />
        {clip !== undefined && <span class="vesper-code-curtain" style={{ left: `${clip}%` }} />}
        {box && (
          <span class="vesper-code-pick" style={{ left: `${box.x * scale}px`, top: `${box.y * scale}px`, width: `${box.w * scale}px`, height: `${box.h * scale}px` }}>
            <span class="vesper-code-pick-label">{box.label}</span>
          </span>
        )}
      </div>
    </Stack>
  );
}

/** `level` counts only branchings (a chain of single children stays open);
 *  past three a branch starts folded, unless a filter is looking into it;
 *  `open` holds the ones the person flipped. */
function LayerRow({ layer, level, all, open, toggle, onHover, onGo }: {
  layer: Layer; level: number; all: boolean; open: Set<number>; toggle: (id: number) => void; onHover: (l: Layer | null) => void; onGo: (src: Source) => void;
}) {
  const shut = !all && layer.children.length > 0 && (level >= 3) !== open.has(layer.id);
  return (
    <>
      <Row gap={0} style={{ paddingLeft: `${level * 12}px` }}>
        <Button iconOnly size="sm" variant="ghost" icon={layer.children.length ? (shut ? 'chevronRight' : 'chevronDown') : 'minus'} disabled={!layer.children.length}
          title={t(shut ? 'studio.k.expand' : 'studio.k.collapse')} onClick={() => toggle(layer.id)} />
        <Item className="vesper-code-layer" title={layer.source ? `${layer.source.file}:${layer.source.line}` : layer.name}
          onHover={on => onHover(on ? layer : null)} onClick={() => layer.source && onGo(layer.source)}>
          <ItemContent>
            <ItemTitle>{layer.name}</ItemTitle>
            {layer.source && <ItemDescription>{layer.source.file.slice(layer.source.file.lastIndexOf('/') + 1)}:{layer.source.line}</ItemDescription>}
          </ItemContent>
        </Item>
      </Row>
      {!shut && layer.children.map(c => <LayerRow key={c.id} layer={c} level={level + (layer.children.length > 1 ? 1 : 0)} all={all} open={open} toggle={toggle} onHover={onHover} onGo={onGo} />)}
    </>
  );
}

export function Preview({ s, onGo, onFind, onInspectCss, dest, onDest }: { s: CodeState; onGo: (src: Source) => void; onFind: (p: Picked) => void; onInspectCss?: (snapshot: CssRuntimeSnapshot | null) => void; dest: 'code' | 'vscode'; onDest: (d: 'code' | 'vscode') => void }) {
  const at = `studio.code.${slug(s.session)}`;
  const isWidth = (v: unknown) => (WIDTHS as readonly unknown[]).includes(v);
  const [width, setWidth] = usePlace<Width>(`${at}.width`, 'fill', isWidth);
  const [second, setSecond] = usePlace<Width>(`${at}.second`, 375, isWidth);
  const [compare, setCompare] = usePlace<Compare>(`${at}.compare`, 'variant', v => ['variant', 'side', 'swipe', 'dual'].includes(v as string));
  const [curtain, setCurtain] = usePlace(`${at}.curtain`, 50, v => typeof v === 'number' && v >= 0 && v <= 100);
  const [picking, setPicking] = useState(false);
  const [finding, setFinding] = useState(false);
  const [bare, setBare] = usePlace(`${at}.bare`, false, v => typeof v === 'boolean');
  const [layersOpen, setLayersOpen] = usePlace(`${at}.layers`, false, v => typeof v === 'boolean');
  const [insides, setInsides] = usePlace(`${at}.insides`, false, v => typeof v === 'boolean');
  const [filter, setFilter] = useState('');
  const [tree, setTree] = useState<{ root: Layer | null; elements: Map<Element, Picked>; count: number }>({ root: null, elements: new Map(), count: 0 });
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [box, setBox] = useState<Box | null>(null);
  const [nonce, setNonce] = useState(0);
  const frame = useRef<Frame>(null);
  const [ref, room] = useRoom();

  const frameOf = (page: string) => (bare ? withQuery(page, 'bare=1') : page);
  const src = frameOf(s.exists ? withBlueprint(s.meta.page || '/', s.name) : (s.meta.page || '/'));
  const original = frameOf(s.meta.page || '/');
  const rel = relativeTo(s.root);

  const doc = () => { try { return frame.current?.contentDocument ?? null; } catch { return null; } };
  const rebuild = () => { const d = doc(); if (d) setTree(readTree(d, rel)); };
  const outline = (el: Element | undefined | null, label: string) => {
    if (!el) { setBox(null); return; }
    const r = el.getBoundingClientRect();
    setBox({ x: r.left, y: r.top, w: r.width, h: r.height, label });
  };

  // Pick: the page under the pointer, outlined; a click opens its code.
  useEffect(() => {
    const d = doc();
    if (!(picking || finding) || !d) { setBox(null); return; }
    let elements = tree.elements;
    const find = (target: EventTarget | null) => {
      let hit = pick(target as Element, elements);
      if (!hit) { const fresh = readTree(d, rel); elements = fresh.elements; setTree(fresh); hit = pick(target as Element, elements); }
      return hit;
    };
    const move = (e: MouseEvent) => {
      const hit = find(e.target);
      const src = hit && codeOf(hit.picked);
      outline(hit?.el, hit ? `${hit.picked.owners[0]?.name ?? hit.picked.tag}${src ? ` · ${src.file.slice(src.file.lastIndexOf('/') + 1)}:${src.line}` : ''}` : '');
    };
    const click = (e: MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const hit = find(e.target);
      const src = hit && codeOf(hit.picked);
      if (hit) onInspectCss?.(inspectComputedCss(hit.el, src));
      if (finding) { if (hit) onFind(hit.picked); setFinding(false); } else if (src) onGo(src);
    };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setPicking(false); setFinding(false); } };
    const stop = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
    d.addEventListener('mousemove', move, true);
    d.addEventListener('click', click, true);
    d.addEventListener('mousedown', stop, true);
    d.addEventListener('keydown', key, true);
    window.addEventListener('keydown', key);
    return () => {
      d.removeEventListener('mousemove', move, true);
      d.removeEventListener('click', click, true);
      d.removeEventListener('mousedown', stop, true);
      d.removeEventListener('keydown', key, true);
      window.removeEventListener('keydown', key);
      setBox(null);
    };
  }, [picking, finding, nonce]);

  const attach = (el: Frame) => {
    if (el === frame.current) return;
    frame.current = el;
    el?.addEventListener('load', () => { onInspectCss?.(null); setTimeout(rebuild, 400); setNonce(n => n + 1); });
  };

  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || s.loading || !tree.root) return;
    opened.current = true;
    if (s.tabs.length) return;
    const first = (l: Layer): Source | undefined => (!l.basic && /^ui\/src\/modules\/(?!navbar|footer)/.test(l.source?.file ?? '') ? l.source : l.children.map(first).find(Boolean));
    const at = first(tree.root);
    if (at) s.open(at.file, { line: at.line, col: at.col });
  }, [tree.root, s.loading]);

  const shown = tree.root && visible(tree.root, filter, insides);
  const toggle = (id: number) => setOpen(o => { const n = new Set(o); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const halves = compare === 'side' || compare === 'dual';
  const each = { w: halves ? Math.floor((room.w - 16) / 2) : room.w, h: room.h };

  return (
    <Stack gap={0} w="fill" h="fill" className="vesper-code-preview">
      <Row gap={1} scroll className="vesper-code-bar">
        <Toggle size="sm" variant="outline" pressed={picking} onPressedChange={() => { setFinding(false); setPicking(p => !p); }} title={t('studio.k.pick_hint')}>{t('studio.k.pick')}</Toggle>
        <Toggle size="sm" variant="outline" pressed={finding} onPressedChange={() => { setPicking(false); setFinding(f => !f); }} title={t('studio.k.find_hint')}>{t('studio.k.find')}</Toggle>
        <ToggleGroup value={dest} onValueChange={(d: 'code' | 'vscode' | null) => d && onDest(d)}>
          <ToggleGroupItem value="code" icon="code" title={t('studio.k.dest_code')} />
          <ToggleGroupItem value="vscode" icon="externalLink" title={t('studio.k.dest_vscode')} />
        </ToggleGroup>
        <Toggle size="sm" variant="outline" pressed={bare} onPressedChange={setBare} title={t('studio.k.bare_hint')}>{t('studio.k.bare')}</Toggle>
        <NativeSelect value={String(width)} aria-label={t('studio.k.width')} title={t('studio.k.width')}
          onChange={(e: Event) => { const v = (e.currentTarget as HTMLSelectElement).value; setWidth(v === 'fill' ? 'fill' : (Number(v) as Width)); }}>
          {WIDTHS.map(w => <option key={w} value={String(w)}>{w === 'fill' ? t('studio.k.fill') : `${w}px`}</option>)}
        </NativeSelect>
        <ToggleGroup value={compare} onValueChange={(c: Compare | null) => c && setCompare(c)}>
          {(['variant', 'side', 'swipe', 'dual'] as const).map(c => (
            <ToggleGroupItem key={c} value={c} icon={{ variant: 'eye', side: 'split', swipe: 'arrowLeft', dual: 'duplicateTab' }[c]} title={t(`studio.k.compare.${c}_hint`)}>{t(`studio.k.compare.${c}`)}</ToggleGroupItem>
          ))}
        </ToggleGroup>
        {compare === 'dual' && (
          <NativeSelect value={String(second)} aria-label={t('studio.k.second_width')} onChange={(e: Event) => { const v = (e.currentTarget as HTMLSelectElement).value; setSecond(v === 'fill' ? 'fill' : (Number(v) as Width)); }}>
            {WIDTHS.map(w => <option key={w} value={String(w)}>{w === 'fill' ? t('studio.k.fill') : `${w}px`}</option>)}
          </NativeSelect>
        )}
        {compare === 'swipe' && <Stack w={120}><Slider label={t('studio.k.curtain')} value={[curtain]} min={0} max={100} format={v => `${v}%`} onValueChange={([v]) => setCurtain(v)} /></Stack>}
        <Separator orientation="vertical" />
        <Toggle size="sm" variant="outline" pressed={layersOpen} onPressedChange={() => { setLayersOpen(o => !o); rebuild(); }}>{t('studio.k.layers')}</Toggle>
        <Spacer />
        <Button iconOnly size="sm" variant="ghost" icon="refresh" title={t('studio.k.reload')} onClick={() => frame.current?.contentWindow?.location.reload()} />
        <Button iconOnly size="sm" variant="ghost" icon="externalLink" title={t('studio.k.open_window')} onClick={() => window.open(src, '_blank', 'noopener')} />
        <Button iconOnly size="sm" variant="ghost" icon="link" title={t('studio.k.copy_link')} onClick={() => navigator.clipboard?.writeText(new URL(src, location.href).href)} />
      </Row>
      <Row gap={0} align="stretch" w="fill" h="fill">
        <Row gap={4} align="stretch" justify="center" w="fill" h="fill" overflow="clip" elRef={ref} className="vesper-code-stage">
          {compare === 'side' && <Screen src={original} width={px(width, each.w)} room={each} label={t('studio.k.original')} />}
          <Screen src={src} width={px(width, each.w)} room={each} frame={attach} box={box}
            label={halves ? t(compare === 'dual' ? 'studio.k.primary' : 'studio.k.variant') : undefined}
            clip={compare === 'swipe' ? curtain : undefined} under={compare === 'swipe' ? original : undefined} />
          {compare === 'dual' && <Screen src={src} width={px(second, each.w)} room={each} label={t('studio.k.secondary')} />}
        </Row>
        {layersOpen && (
          <Stack gap={2} w={260} h="fill" className="vesper-code-layers">
            <Row gap={1}>
              <TypographyMuted>{t('studio.k.components', { n: tree.count })}</TypographyMuted>
              <Spacer />
              <Button iconOnly size="sm" variant="ghost" icon="refresh" title={t('studio.k.reread')} onClick={rebuild} />
            </Row>
            <Input type="search" value={filter} placeholder={t('studio.k.find_layer')} aria-label={t('studio.k.find_layer')} onInput={(e: Event) => setFilter((e.currentTarget as HTMLInputElement).value)} />
            <Toggle size="sm" variant="outline" pressed={insides} onPressedChange={() => setInsides(i => !i)} title={t('studio.k.insides_hint')}>{t('studio.k.insides')}</Toggle>
            <Stack gap={0} h="fill" overflow="scroll">
              {shown ? <LayerRow layer={shown} level={0} all={!!filter.trim()} open={open} toggle={toggle} onGo={onGo}
                onHover={l => outline(l?.dom, l ? l.name : '')} /> : <TypographyMuted>{t('studio.k.no_layers')}</TypographyMuted>}
            </Stack>
          </Stack>
        )}
      </Row>
    </Stack>
  );
}
