// Vesper's own right-click. An area marks itself `data-menu="<name>"` and a
// view says what that menu offers (`useMenu`); a right-click inside the area
// opens it at the pointer, drawn by the basic context menu. Anywhere else —
// in a field, on a link or an image, over selected text, or with Shift held —
// the browser's own menu stays (paste, spelling, open in a new tab, inspect).
// The Menu key and Shift+F10 open it too, under the focused area.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { ContextMenuContent } from '/ui/components/basics/context-menu/ContextMenu.tsx';

type Build = (area: HTMLElement) => ComponentChildren;
const menus = new Map<string, { current: Build }>();

/** What the menu of the areas marked `data-menu={name}` offers, built when it opens. */
export function useMenu(name: string, build: Build) {
  const latest = useRef(build);
  latest.current = build;
  useEffect(() => {
    menus.set(name, latest);
    return () => { if (menus.get(name) === latest) menus.delete(name); };
  }, [name]);
}

const NATIVE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), a[href], img, video, audio, iframe';

/** Mounted once, in the app's root. */
export function AppMenu() {
  const [menu, setMenu] = useState<{ x: number; y: number; items: ComponentChildren } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onContext = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      // Someone already answered this right-click (a component's own menu): leave it.
      if (e.defaultPrevented || e.shiftKey || !target?.closest || target.closest(NATIVE) || String(window.getSelection() ?? '').trim()) return;
      const area = target.closest<HTMLElement>('[data-menu]');
      const items = area ? menus.get(area.dataset.menu ?? '')?.current(area) : null;
      if (!area || !items) return;
      e.preventDefault();
      // From the keyboard there is no pointer: the menu opens under the area.
      const keyboard = e.clientX === 0 && e.clientY === 0;
      const r = area.getBoundingClientRect();
      setMenu({ x: keyboard ? r.left : e.clientX, y: keyboard ? r.bottom : e.clientY, items });
    };
    document.addEventListener('contextmenu', onContext);
    return () => document.removeEventListener('contextmenu', onContext);
  }, []);

  useEffect(() => {
    if (!menu) return;
    // ContextMenuContent portals into a floating layer outside `box`.
    // Clicks inside that layer must reach menu actions before we close it.
    const outside = (e: Event) => {
      const target = e.target as Element | null;
      if (box.current?.contains(target) || target?.closest?.('.vesper-context-menu-content')) return;
      setMenu(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(null); };
    const gone = () => setMenu(null);
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', gone);
    window.addEventListener('blur', gone);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', gone);
      window.removeEventListener('blur', gone);
    };
  }, [menu]);

  if (!menu) return null;
  return (
    <div ref={box}>
      <ContextMenuContent open pos={{ x: menu.x, y: menu.y }} closeMenu={() => setMenu(null)}>{menu.items}</ContextMenuContent>
    </div>
  );
}
