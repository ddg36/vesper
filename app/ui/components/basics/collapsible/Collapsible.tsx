import { h } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { cloneElement } from 'preact';
import { frameTask } from '../_shared/frameTask.ts';
import { ScrollFollow } from '../_shared/scrollFollow.ts';
import { Icon } from '/ui/components/basics/icon/Icon.tsx';
import { Badge } from '/ui/components/basics/badge/Badge.tsx';
import { Row } from '/ui/components/basics/layout/Layout.tsx';
import { Spinner } from '/ui/components/basics/spinner/Spinner.tsx';
import './collapsible.css';

// Trigger/Content can be nested inside a <div> wrapper (e.g. a
// header with title + trigger beside it) -- cloning only DIRECT children
// leaves them without onClick. Always recurse, even after a match (a
// node that matches can have ANOTHER target nested inside).
function injectRecursive(node, mapFn) {
  if (node == null || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(n => injectRecursive(n, mapFn));
  let current = mapFn(node) ?? node;
  if (current.props?.children != null) {
    const newChildren = injectRecursive(current.props.children, mapFn);
    if (newChildren !== current.props.children) current = cloneElement(current, { children: newChildren });
  }
  return current;
}

// Same no-Context pattern as Accordion -- clones Trigger/Content passing them
// the open state. The height animation uses the CSS grid-template-rows
// 0fr/1fr trick (no measuring with JS/ResizeObserver -- avoids that whole
// class of bugs, like the infinite loop that happened in Chart).
export function Collapsible({ open, defaultOpen = false, onOpenChange, disabled, className = '', children }) {
  const [internal, setInternal] = useState(defaultOpen);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : internal;

  function toggle() {
    if (disabled) return;
    const next = !isOpen;
    if (!controlled) setInternal(next);
    onOpenChange?.(next);
  }

  const cloned = injectRecursive(children, child => {
    if (child?.type === CollapsibleTrigger) return cloneElement(child, { onClick: toggle, open: isOpen, disabled });
    if (child?.type === CollapsibleContent) return cloneElement(child, { open: isOpen });
    return child;
  });

  return <div class={['vesper-collapsible', className].filter(Boolean).join(' ')} data-state={isOpen ? 'open' : 'closed'}>
      {cloned}
    </div>;
}

// chevron: 'end' (a ⌄ after the label, turning up when open), 'start'
// (a › before it, turning down: a disclosure line, like a tool call) or
// 'none' (the whole trigger is its own mark, e.g. a folded block's peek).
export function CollapsibleTrigger({ onClick, open, disabled, chevron = 'end', className = '', children, ...rest }) {
  const mark = chevron === 'none' ? null : <Icon name={chevron === 'start' ? 'chevronRight' : 'chevronDown'} size={14} class={`vesper-collapsible-chevron is-${chevron}`} />;
  return <button
      type="button"
      class={['vesper-collapsible-trigger', className].filter(Boolean).join(' ')}
      onClick={onClick}
      disabled={disabled}
      aria-expanded={open ? 'true' : 'false'}
      {...rest}
    >
      {chevron === 'start' && mark}
      {children}
      {chevron !== 'start' && mark}
    </button>;
}

// The caller's box (its padding, its border) is the innermost one: on the
// box that shrinks to 0 a padding would stay visible as a sliver while
// closed. Closed, what is inside is out of reach (inert): no Tab into a
// hidden copy button.
export function CollapsibleContent({ open, className = '', elRef = undefined, children }) {
  return <div class="vesper-collapsible-content-wrap" data-state={open ? 'open' : 'closed'} inert={!open || undefined}>
      <div class="vesper-collapsible-content"><div ref={elRef} class={className || undefined}>{children}</div></div>
    </div>;
}

// While a line runs, its detail and any output box inside it (a <pre>) keep
// the end in view as text arrives — unless the person scrolled up in one to
// read; back at its end, it follows again (the transcript's own rule).
function useFollowEnd(ref: { current: HTMLElement | null }, active: boolean) {
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    const policies = new WeakMap<Element, ScrollFollow>();
    const policy = (el: Element) => {
      let value = policies.get(el);
      if (!value) { value = new ScrollFollow(); policies.set(el, value); }
      return value;
    };
    const targetFor = (target: EventTarget | null): HTMLElement => {
      const pre = target instanceof Element ? target.closest('pre') : null;
      return pre && root.contains(pre) ? pre as HTMLElement : root;
    };
    const onScroll = (event: Event) => {
      const el = event.target as HTMLElement;
      if (el !== root && (!el.matches('pre') || !root.contains(el))) return;
      const remaining = el.scrollHeight - el.scrollTop - el.clientHeight;
      policy(el).scrolled(el.scrollTop, remaining);
    };
    // Only actual upward movement interrupts following. DOM growth sometimes
    // fires scroll events before the next paint, without any reader gesture.
    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        const el = targetFor(event.target);
        if (el.scrollHeight > el.clientHeight + 1) policy(el).pause();
      }
    };
    let touchY: number | null = null;
    const onTouchStart = (event: TouchEvent) => { touchY = event.touches[0]?.clientY ?? null; };
    const onTouchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY;
      if (y === undefined) return;
      if (touchY !== null && y > touchY + 1) policy(targetFor(event.target)).pause();
      touchY = y;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) policy(targetFor(event.target)).pause();
    };
    const follow = () => {
      // Read geometry before writing any scroll position to avoid reflow loops.
      const targets = [root, ...root.querySelectorAll('pre')]
        .filter(el => policy(el).active)
        .map(el => ({ el, height: el.scrollHeight, visible: el.clientHeight }))
        .filter(({ height, visible }) => height > visible);
      for (const { el, height, visible } of targets) {
        el.scrollTop = height;
        policy(el).pinned(height, visible);
      }
    };
    const task = frameTask(follow);
    root.addEventListener('scroll', onScroll, true);
    root.addEventListener('wheel', onWheel, { capture: true, passive: true });
    root.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    root.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    root.addEventListener('keydown', onKeyDown, true);
    const observer = new MutationObserver(task.schedule);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    const resize = new ResizeObserver(task.schedule);
    if (root.firstElementChild) resize.observe(root.firstElementChild);
    follow();
    return () => {
      task.cancel();
      observer.disconnect();
      resize.disconnect();
      root.removeEventListener('scroll', onScroll, true);
      root.removeEventListener('wheel', onWheel, true);
      root.removeEventListener('touchstart', onTouchStart, true);
      root.removeEventListener('touchmove', onTouchMove, true);
      root.removeEventListener('keydown', onKeyDown, true);
    };
  }, [active]);
}

// The line variant (Aurora's tool line): one quiet line — › a mark for its
// tone (a spinner while running, ✓, ✕), a name, what it is about cut to the
// width (whole on hover), a rail on its left colored by the tone — that opens
// to its detail, which may hold more lines (steps inside a step).
const MARK = { running: null, success: 'check', error: 'close', neutral: null };

// kind: 'step' (a tool, a step: a mono name and a rail) or 'aside' (a model's
// thinking: a plain word, no rail, the detail on a soft ground that scrolls
// by itself). icon: status mark override (thinking); toolIcon: separate
// persistent tool identity glyph, even when the status spinner is active.
export function CollapsibleLine({ label, about = '', tone = 'neutral', kind = 'step', icon = '', toolIcon = '', badge = '', badgeVariant = 'destructive', defaultOpen = false, onOpenChange = undefined, children = null }: {
  label: string; about?: string; tone?: 'neutral' | 'running' | 'success' | 'error'; kind?: 'step' | 'aside'; icon?: string; toolIcon?: string; badge?: string; badgeVariant?: string; defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void; children?: any;
}) {
  const mark = icon || MARK[tone];
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(defaultOpen);
  useFollowEnd(body, tone === 'running' && open);
  return (
    <Collapsible open={open} disabled={false} onOpenChange={next => { setOpen(next); onOpenChange?.(next); }} className={`vesper-collapsible-line is-${tone} is-${kind}`}>
      <CollapsibleTrigger chevron="start" className="vesper-collapsible-line-head" title={about || undefined}>
        {tone === 'running' ? <Spinner size={12} /> : mark && <Icon name={mark} size={12} class="vesper-collapsible-line-mark" />}
        {toolIcon && <Icon name={toolIcon} size={14} class="vesper-collapsible-line-tool-icon" />}
        <span class="vesper-collapsible-line-label">{label}</span>
        {about && <span class="vesper-collapsible-line-about">{about}</span>}
        {badge && <Badge variant={badgeVariant}>{badge}</Badge>}
      </CollapsibleTrigger>
      <CollapsibleContent className="vesper-collapsible-line-body" elRef={body}>{children}</CollapsibleContent>
    </Collapsible>
  );
}

// The block variant (Aurora's note block): a card with a rail on its left
// colored by its kind, a head — the fold, its number (how an agent names
// it), its type, a title of its own, its actions — and its body. Folded, it
// keeps one line of what it holds, which opens it again. `onHead` gets the
// pointer on the head's free space (to drag the block somewhere else);
// `drop` draws the line where a dragged block would land. `quiet` is the
// document look: no box, only the rail, and the head floats in on hover or focus.
export type BlockTone = 'text' | 'list' | 'view' | 'media';

export function CollapsibleBlock({ number, type, icon = '', iconOnlyType = false, typeControls = null, title = '', onTitle, titleControls = null, titlePlaceholder = '', tone = 'text', variant = 'card', peek = '', open, defaultOpen = true, onOpenChange, onHead, drop = null, actions = null, className = '', children = null }: {
  number?: number | string; type: string; icon?: string; iconOnlyType?: boolean; typeControls?: any; title?: string; onTitle?: (title: string) => void; titleControls?: any; titlePlaceholder?: string;
  tone?: BlockTone; variant?: 'card' | 'quiet' | 'overlay'; peek?: string; open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void;
  onHead?: (e: PointerEvent) => void; drop?: 'before' | 'after' | null; actions?: any; className?: string; children?: any;
}) {
  const fromHead = (e: PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, input, select, textarea, a, [role="button"]')) return;
    onHead?.(e);
  };
  return (
    <Collapsible open={open} defaultOpen={defaultOpen} onOpenChange={onOpenChange} className={['vesper-collapsible-block', `is-${tone}`, variant === 'quiet' && 'is-quiet', variant === 'overlay' && 'is-overlay', drop && `is-drop-${drop}`, className].filter(Boolean).join(' ')}>
      <div class="vesper-collapsible-block-head" onPointerDown={onHead ? fromHead : undefined}>
        <CollapsibleTrigger chevron="start" className="vesper-collapsible-block-fold" aria-label={type}>
          {number !== undefined && <span class="vesper-collapsible-block-number">{number}</span>}
        </CollapsibleTrigger>
        <span class="vesper-collapsible-block-type" title={iconOnlyType && icon ? type : undefined} role={iconOnlyType && icon ? 'img' : undefined} aria-label={iconOnlyType && icon ? type : undefined}>
          {icon && <Icon name={icon} size={12} />}{(!iconOnlyType || !icon) && type}
        </span>
        {typeControls && <span class="vesper-collapsible-block-type-controls">{typeControls}</span>}
        {onTitle && <input class="vesper-collapsible-block-title" value={title} placeholder={titlePlaceholder} aria-label={titlePlaceholder || type}
          onInput={(e: Event) => onTitle((e.currentTarget as HTMLInputElement).value)} />}
        {!onTitle && title && <span class="vesper-collapsible-block-title is-text">{title}</span>}
        {titleControls && <span class="vesper-collapsible-block-title-controls">{titleControls}</span>}
        {actions && <Row gap={0} align="center" scroll className="vesper-collapsible-block-actions">{actions}</Row>}
      </div>
      {variant === 'quiet' && title && <span class="vesper-collapsible-block-caption">{title}</span>}
      <CollapsibleTrigger chevron="none" className="vesper-collapsible-block-peek">{peek || '…'}</CollapsibleTrigger>
      <CollapsibleContent className="vesper-collapsible-block-body">{children}</CollapsibleContent>
    </Collapsible>
  );
}
