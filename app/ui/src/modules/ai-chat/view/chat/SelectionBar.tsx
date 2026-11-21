// Selecting text in the transcript shows a small bar over it: explain,
// summarize, ask about it, copy… (for code: explain, find bugs…; for an
// error: fix). What each action does is the chat's (onAct).
import { useEffect, useRef, useState } from 'preact/hooks';
import { Button } from '/ui/components/basics/button/Button.tsx';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '/ui/components/basics/dropdown-menu/DropdownMenu.tsx';
import { t } from '../../../../i18n';
import { actionsFor, type SelectAction } from '../../scripts/chat/selection';

const ICONS: Record<SelectAction, string> = {
  explain: 'info', summarize: 'minimize', simplify: 'sparkles', translate: 'globe', examples: 'book', deeper: 'search', table: 'layers', visual: 'chart', elsewhere: 'history',
  explain_code: 'code', bugs: 'search', tests: 'check', improve: 'wand', fix: 'wand', ask: 'edit', copy: 'copy', note: 'note', task: 'crosshair',
};
// Keep the bar on screen: half its usual width from each side.
const EDGE = 170;

interface Picked { text: string; code: boolean; x: number; y: number; below: boolean }

export function SelectionBar({ scope, onAct }: {
  scope: { current: HTMLElement | null };
  onAct: (action: SelectAction, text: string, code: boolean) => void;
}) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const [more, setMore] = useState(false);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const read = () => {
      const sel = document.getSelection();
      const root = scope.current;
      if (!sel || sel.isCollapsed || !sel.rangeCount || !root) return setPicked(null);
      const range = sel.getRangeAt(0);
      if (!root.contains(range.commonAncestorContainer)) return setPicked(null);
      const text = sel.toString().trim();
      if (text.length < 2) return setPicked(null);
      const r = range.getBoundingClientRect();
      const node = range.commonAncestorContainer;
      const el = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
      const below = r.top < 72;
      setPicked({
        text, code: Boolean(el?.closest('pre, code')), below,
        x: Math.min(Math.max(r.left + r.width / 2, EDGE), innerWidth - EDGE), y: below ? r.bottom + 8 : r.top - 8,
      });
    };
    // Read once the mouse or the keys settle, not on every step of a drag.
    const settle = (e: Event) => { if (!bar.current?.contains(e.target as Node)) setTimeout(read, 0); };
    const away = (e: MouseEvent) => { if (!bar.current?.contains(e.target as Node)) { setPicked(null); setMore(false); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPicked(null); };
    const root = scope.current;
    document.addEventListener('mouseup', settle);
    document.addEventListener('keyup', settle);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    root?.addEventListener('scroll', read, { passive: true });
    return () => {
      document.removeEventListener('mouseup', settle);
      document.removeEventListener('keyup', settle);
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', key);
      root?.removeEventListener('scroll', read);
    };
  }, [scope.current]);

  if (!picked) return null;
  const { main, more: rest } = actionsFor(picked.text, picked.code);
  const act = (action: SelectAction) => {
    onAct(action, picked.text, picked.code);
    setPicked(null);
    setMore(false);
  };
  return (
    // mousedown here must not end the selection the bar acts on.
    <div ref={bar} role="toolbar" aria-label={t('chat.select.title')} class={`vesper-select-bar${picked.below ? ' is-below' : ''}`}
      style={{ left: `${picked.x}px`, top: `${picked.y}px` }} onMouseDown={(e: MouseEvent) => e.preventDefault()}>
      {main.map(a => <Button key={a} size="xs" variant="ghost" icon={ICONS[a]} onClick={() => act(a)}>{t(`chat.select.${a}`)}</Button>)}
      <DropdownMenu open={more} onOpenChange={setMore}>
        <DropdownMenuTrigger><Button iconOnly size="xs" variant="ghost" icon="moreHorizontal" title={t('chat.select.more')} /></DropdownMenuTrigger>
        <DropdownMenuContent align="end" portal={false}>
          {rest.map(a => <DropdownMenuItem key={a} icon={ICONS[a]} onClick={() => act(a)}>{t(`chat.select.${a}`)}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
