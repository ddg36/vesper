// Shared ordered media inventory for Chat, ComfyUI, Scratchpad and other
// lightbox clients. The caller owns the inventory and optional current index;
// the viewer owns only navigation, not media storage or module-specific routes.
export type MediaKind = 'image' | 'video' | 'audio';

export interface MediaItem {
  src: string;
  kind?: MediaKind;
  alt?: string;
  name?: string;
  /** Optional provenance for consumer actions such as a Scratchpad export. */
  prompt?: string;
  tags?: string[];
  generator?: string;
  entryId?: string;
}

export function kindOfMedia(src: string, mimeType?: string): MediaKind {
  const mime = (mimeType || /^data:([^;,]+)/i.exec(src)?.[1] || '').toLowerCase();
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'image';
  const path = src.split(/[?#]/, 1)[0].toLowerCase();
  if (/\.(mp4|webm|mov|m4v|ogv)$/.test(path)) return 'video';
  if (/\.(mp3|wav|ogg|flac|m4a|aac|opus)$/.test(path)) return 'audio';
  return 'image';
}

/** At either end navigation stops: never leak the arrow to the application
 *  underneath, and never wrap to an unrelated item without the user's intent. */
export function galleryStep(current: number, direction: -1 | 1, length: number): number {
  return Math.min(Math.max(0, length - 1), Math.max(0, current + direction));
}

export function galleryIndex(items: readonly MediaItem[], src: string, preferred?: number): number {
  if (preferred !== undefined && Number.isInteger(preferred) && preferred >= 0 && preferred < items.length) return preferred;
  const index = items.findIndex(item => item.src === src);
  return Math.max(0, index);
}

export function galleryKey(event: Pick<KeyboardEvent, 'key' | 'altKey' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'target'>): -1 | 1 | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return null;
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return null;
  const target = event.target;
  if (typeof Element !== 'undefined' && target instanceof Element && target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"], [role="slider"], [role="menu"], [role="listbox"], .vesper-popover-content, .vesper-dropdown-menu-content')) return null;
  return event.key === 'ArrowLeft' ? -1 : 1;
}
