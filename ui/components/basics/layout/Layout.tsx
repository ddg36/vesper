import { h } from 'preact';
import type { ComponentChildren, JSX } from 'preact';
import { useRef } from 'preact/hooks';
import { useWheelHorizontalScroll } from '/ui/components/basics/_shared/useWheelHorizontalScroll.tsx';
import './layout.css';

// The "kinds of div": layout lives in the TSX where the view is drawn
// (`<Row gap={3}>`), not in a class in a CSS file elsewhere — one small,
// anchored edit changes it (a blueprint, a person, a small model). Gaps are
// the spacing tokens: gap={2} = var(--vesper-space-2).

type Gap = 0 | 1 | 2 | 3 | 4 | 5 | 6;
type Align = 'start' | 'center' | 'end' | 'stretch' | 'baseline';
type Justify = 'start' | 'center' | 'end' | 'between';

type Props = Omit<JSX.HTMLAttributes<HTMLElement>, 'wrap'> & {
  /** The element to draw (`header`, `nav`, `form`...); a `div` by default. */
  as?: string;
  gap?: Gap;
  /** Take the free room of the Row / Stack it sits in (and shrink below
   *  its content instead of pushing the page wider). */
  grow?: boolean;
  /** The drawn element, when the view needs it (a form's ref, focus...). */
  elRef?: any;
  className?: string;
  children?: ComponentChildren;
};

// `elRef`, not `ref`: Preact does not hand a function component its ref.
function Layout({ as = 'div', base, gap, grow, className = '', mods, elRef, ...rest }: Props & { base: string; mods: (string | false | undefined)[] }) {
  const cls = [base, gap !== undefined && `vesper-gap-${gap}`, grow && 'vesper-grow', ...mods, className].filter(Boolean).join(' ');
  return h(as, { class: cls, ref: elRef, ...rest });
}

/** A column: children one under the other. `scroll`: scrolls up and down
 *  when taller than its room (inside a flex parent too). */
export function Stack({ gap = 2, align, justify, scroll = false, ...rest }: Props & { align?: Align; justify?: Justify; scroll?: boolean }) {
  return <Layout base="vesper-stack" gap={gap} mods={[align && `vesper-align-${align}`, justify && `vesper-justify-${justify}`, scroll && 'vesper-scroll-y']} {...rest} />;
}

/** A row: children side by side, centered on the cross axis by default;
 *  `wrap` lets them flow onto more lines, `scroll` keeps one line that
 *  scrolls sideways (the mouse wheel too) instead of poking out. */
export function Row({ gap = 2, align = 'center', justify, wrap = false, scroll = false, elRef, ...rest }: Props & { align?: Align; justify?: Justify; wrap?: boolean; scroll?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useWheelHorizontalScroll(scroll ? ref : { current: null });
  // Ours (the wheel) and the caller's, both on the drawn element.
  const both = (el: HTMLElement | null) => {
    ref.current = el;
    if (typeof elRef === 'function') elRef(el);
    else if (elRef) elRef.current = el;
  };
  return <Layout base="vesper-row" gap={gap} elRef={both} mods={[`vesper-align-${align}`, justify && `vesper-justify-${justify}`, wrap && 'vesper-wrap', scroll && 'vesper-scroll-x']} {...rest} />;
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
