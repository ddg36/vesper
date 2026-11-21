// Links between modules ({view: tab, id?}), e.g. a notification opening its
// chat. The shell switches tab; the target module picks the id, now or when
// it mounts for the first time (`takeLink`).
export interface Link {
  view: string;
  id?: string;
  /** Text for the target to type in (a terminal: a command, typed, never run). */
  input?: string;
  /** Something for the target to take in: pages to draw on (UI Studio), an image to attach (the chat),
   *  a workflow to open (ComfyUI, API format) and the kind of picture it is for. */
  data?: { pages?: unknown[]; image?: string; workflow?: unknown; name?: string; mode?: string; workspace?: string; path?: string; mcpClientId?: string };
}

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

/** The pending link for this view, once; with `wanted`, only a link it
 *  accepts (so two takers of one view never take each other's). */
export function takeLink(view: string, wanted?: (link: Link) => boolean): Link | null {
  if (pending?.view !== view || (wanted && !wanted(pending))) return null;
  const link = pending;
  pending = null;
  return link;
}
