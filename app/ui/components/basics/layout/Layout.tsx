import { h } from 'preact';
import type { ComponentChildren, JSX } from 'preact';
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { frameTask } from '../_shared/frameTask.ts';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.tsx';
import './layout.css';

// The "kinds of div": layout lives in the TSX where the view is drawn
// (`<Row gap={3}>`), not in a class in a CSS file elsewhere — one small,
// anchored edit changes it (a blueprint, a person, a small model). Gaps are
// the spacing tokens: gap={2} = var(--vesper-space-2).
//
// Each box says how big it is on each axis (`w`, `h`), the way a design
// tool does it:
//   'hug'   as big as its content (a button, a label);
//   'fill'  all the room its Row / Stack / Screen leaves free — and it
//           shrinks below its content instead of pushing the page (a chat's
//           message list, a sidebar's height);
//   240 / '40%' / '12rem'   exactly that (a sidebar, a 48px bar).
// A `fill` box needs a parent that knows its size on that axis — a Screen,
// a fixed box or another fill box, never a hug one: that broken chain is
// what made the whole page scroll instead of the chat. What does not fit
// is up to `overflow` (scroll it, clip it, or let it show).

type Gap = 0 | 1 | 2 | 3 | 4 | 5 | 6;
type Align = 'start' | 'center' | 'end' | 'stretch' | 'baseline';
type Justify = 'start' | 'center' | 'end' | 'between';
type Length = number | string;
/** 'hug', 'fill', or a fixed size: px (a number) or any CSS length. */
export type Size = 'hug' | 'fill' | Length;
export type Overflow = 'visible' | 'clip' | 'scroll' | 'scroll-x' | 'scroll-y';

type Props = Omit<JSX.HTMLAttributes<HTMLElement>, 'wrap'> & {
  /** The element to draw (`header`, `nav`, `form`...); a `div` by default. */
  as?: string;
  gap?: Gap;
  /** Take the free room of the Row / Stack it sits in (and shrink below
   *  its content instead of pushing the page wider). */
  grow?: boolean;
  /** Width and height: 'hug', 'fill', or a fixed size. */
  w?: Size;
  h?: Size;
  minW?: Length;
  maxW?: Length;
  minH?: Length;
  maxH?: Length;
  /** What does not fit: 'scroll' (both ways), 'scroll-x', 'scroll-y',
   *  'clip' (cut off), or 'visible' (the default: it shows past the edge). */
  overflow?: Overflow;
  /** Folds the box's fixed size (`w`, else `h`) down to `rail`: 0 by
   *  default (gone), or 52 to keep a sidebar's icons. Animated; the content
   *  stays mounted, and out of the tab order while folded to nothing.
   *  Without a fixed size the box is simply hidden. */
  collapsed?: boolean;
  rail?: Length;
  /** A room: what floats inside it (a floating sidebar, a menu, a popover)
   *  is placed and clipped here instead of over the whole app. */
  contain?: boolean;
  /** The drawn element, when the view needs it (a form's ref, focus...). */
  elRef?: any;
  className?: string;
  children?: ComponentChildren;
};

const px = (v: Length) => (typeof v === 'number' ? `${v}px` : v);
const fixed = (v?: Size): v is Length => v !== undefined && v !== 'hug' && v !== 'fill';
const sizeClass = (axis: 'w' | 'h', v?: Size) => v !== undefined && `vesper-${axis}-${fixed(v) ? 'fixed' : v}`;

// `elRef`, not `ref`: Preact does not hand a function component its ref.
function Layout({ as = 'div', base, gap, grow, w, h: height, minW, maxW, minH, maxH, overflow, collapsed, rail = 0, contain, className = '', mods, elRef, style, ...rest }: Props & { base: string; mods: (string | false | undefined)[] }) {
  const foldW = fixed(w);
  const foldH = !foldW && fixed(height);
  const shut = collapsed && !foldW && !foldH;
  const gone = collapsed && (shut || parseFloat(px(rail)) === 0);
  const cls = [base, gap !== undefined && `vesper-gap-${gap}`, grow && 'vesper-grow', sizeClass('w', w), sizeClass('h', height),
    overflow && overflow !== 'visible' && `vesper-overflow-${overflow}`, collapsed !== undefined && 'vesper-foldable',
    collapsed && 'vesper-collapsed', shut && 'vesper-shut', contain && 'vesper-contain', ...mods, className].filter(Boolean).join(' ');
  const size: Record<string, string> = {};
  if (fixed(w)) size.width = px(collapsed && foldW ? rail : w);
  if (fixed(height)) size.height = px(collapsed && foldH ? rail : height);
  if (minW !== undefined) size.minWidth = px(minW);
  if (maxW !== undefined) size.maxWidth = px(maxW);
  if (minH !== undefined) size.minHeight = px(minH);
  if (maxH !== undefined) size.maxHeight = px(maxH);
  return h(as, {
    class: cls,
    ref: elRef,
    ...rest,
    style: Object.keys(size).length ? { ...size, ...(style as object) } : style,
    inert: gone || undefined,
    'data-vesper-room': contain ? '' : undefined,
  } as any);
}

/** The root of a page: exactly the window, and nothing pokes out of it —
 *  every `fill` chain starts here. A column, like Stack. */
export function Screen({ gap = 0, ...rest }: Props) {
  return <Layout base="vesper-stack vesper-screen" gap={gap} mods={[]} {...rest} />;
}

/** A column: children one under the other. `scroll`: scrolls up and down
 *  when taller than its room (inside a flex parent too). */
export function Stack({ gap = 2, align, justify, scroll = false, ...rest }: Props & { align?: Align; justify?: Justify; scroll?: boolean }) {
  return <Layout base="vesper-stack" gap={gap} mods={[align && `vesper-align-${align}`, justify && `vesper-justify-${justify}`, scroll && 'vesper-scroll-y']} {...rest} />;
}

/** A scrolling Row marks the ends that have more to see (`data-more="start
 *  end"`), so its CSS fades them: cut-off tabs say there is more. */
function useMoreMarks(ref: { current: HTMLElement | null }, on: boolean) {
  useEffect(() => {
    const el = ref.current;
    if (!on || !el) return;
    const mark = () => {
      const more = [el.scrollLeft > 1 && 'start', el.scrollLeft + el.clientWidth < el.scrollWidth - 1 && 'end'].filter(Boolean).join(' ');
      if (more !== (el.dataset.more ?? '')) {
        if (more) el.dataset.more = more;
        else delete el.dataset.more;
      }
    };
    const task = frameTask(mark);
    mark();
    el.addEventListener('scroll', task.schedule, { passive: true });
    const resized = new ResizeObserver(task.schedule);
    resized.observe(el);
    const changed = new MutationObserver(task.schedule);
    changed.observe(el, { childList: true, subtree: true, characterData: true });
    return () => { task.cancel(); el.removeEventListener('scroll', task.schedule); resized.disconnect(); changed.disconnect(); delete el.dataset.more; };
  }, [on]);
}

/** A row: children side by side, centered on the cross axis by default;
 *  `wrap` lets them flow onto more lines, `scroll` keeps one line that
 *  scrolls sideways (the mouse wheel too) instead of poking out, its cut
 *  ends faded. */
export function Row({ gap = 2, align = 'center', justify, wrap = false, scroll = false, elRef, ...rest }: Props & { align?: Align; justify?: Justify; wrap?: boolean; scroll?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useWheelHorizontalScroll(ref, scroll);
  useMoreMarks(ref, scroll);
  // Ours (the wheel, the marks) and the caller's, both on the drawn element.
  const both = useCallback((el: HTMLElement | null) => {
    ref.current = el;
    if (typeof elRef === 'function') elRef(el);
    else if (elRef) elRef.current = el;
  }, [elRef]);
  return <Layout base="vesper-row" gap={gap} elRef={both} mods={[`vesper-align-${align}`, justify && `vesper-justify-${justify}`, wrap && 'vesper-wrap', scroll && 'vesper-scroll-x']} {...rest} />;
}

/** A two-pane workspace which adapts to its OWN width (including split
 *  browser views). Unlike viewport media queries, this also works inside
 *  dialogs, embedded panes, and future Vesper tabs.
 *
 *  Children: <Stack className="vesper-adaptive-sidebar"> for settings,
 *  followed by <Stack className="vesper-adaptive-content"> for the stage.
 *  Both stay mounted, including queued jobs and inputs.
 */
export function AdaptiveWorkspace({
  className = '',
  settingsLabel = 'Ajustes',
  contentLabel = 'Vista y generar',
  footer,
  children,
}: {
  className?: string;
  settingsLabel?: string;
  contentLabel?: string;
  footer?: ComponentChildren;
  children?: ComponentChildren;
}) {
  const [panel, setPanel] = useState<'settings' | 'content'>('content');
  return (
    <div class={['vesper-adaptive-workspace', className].filter(Boolean).join(' ')} data-panel={panel}>
      <div class="vesper-adaptive-toolbar" role="group" aria-label="Panel de trabajo">
        <button type="button" class={panel === 'content' ? 'is-active' : ''}
          aria-pressed={panel === 'content'} onClick={() => setPanel('content')}>
          {contentLabel}
        </button>
        <button type="button" class={panel === 'settings' ? 'is-active' : ''}
          aria-pressed={panel === 'settings'} onClick={() => setPanel('settings')}>
          {settingsLabel}
        </button>
      </div>
      <div class="vesper-adaptive-body">{children}</div>
      {footer && <div class="vesper-adaptive-footer">{footer}</div>}
    </div>
  );
}

/** A grid that fits as many columns as there is room for, each at least
 *  `min` wide. */
export function Grid({ gap = 3, min = '200px', style, ...rest }: Props & { min?: string }) {
  return <Layout base="vesper-grid" gap={gap} mods={[]} style={{ '--vesper-grid-min': min, ...(style as object) }} {...rest} />;
}

/** Takes the free room in a Row or Stack: what follows goes to the far end. */
export function Spacer() {
  return <span class="vesper-spacer" aria-hidden="true" />;
}
