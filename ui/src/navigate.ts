// Links between modules ({view: tab, id?}), e.g. a notification opening its
// chat. The shell switches tab; the target module picks the id, now or when
// it mounts for the first time (`takeLink`).
export interface Link { view: string; id?: string }

const listeners = new Set<(link: Link) => void>();
let pending: Link | null = null;

export function navigate(link: Link) {
  pending = link;
  listeners.forEach(listener => listener(link));
}

export function onNavigate(listener: (link: Link) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The pending link for this view, once. */
export function takeLink(view: string): Link | null {
  if (pending?.view !== view) return null;
  const link = pending;
  pending = null;
  return link;
}
