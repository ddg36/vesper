// The user's live events (/api/events, SSE), one connection for every
// module: a browser allows only 6 HTTP/1.1 connections per host, and each
// open EventSource holds one. Events only wake modules; they reload the
// truth from the API. `{type: "open"}` is emitted on every (re)connect.
type Listener = (event: { type: string; [key: string]: any }) => void;

const listeners = new Set<Listener>();
let source: EventSource | null = null;
let wakeExtension: (() => void) | null = null;
// In the framed browser shell, Chromium owns authorization; direct SSE
// cookies are intentionally unavailable. Refresh notes on panel focus.
const extensionSurface = () => location.protocol === 'chrome-extension:' ||
  (window.parent !== window && new URLSearchParams(location.search).get('vesper_embed') === '1');

export function onEvent(listener: Listener): () => void {
  listeners.add(listener);
  // Extension pages cannot open Vesper's same-origin EventSource with a
  // third-party cookie. Refresh from canonical Rust when the panel resumes.
  if (extensionSurface() && !wakeExtension) {
    const refresh = () => listeners.forEach(l => l({ type: 'open' }));
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisible);
    wakeExtension = () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }
  if (!source && !extensionSurface()) {
    source = new EventSource('/api/events');
    source.onopen = () => listeners.forEach(l => l({ type: 'open' }));
    source.onmessage = message => {
      const event = JSON.parse(message.data);
      listeners.forEach(l => l(event));
    };
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      source?.close();
      source = null;
      wakeExtension?.();
      wakeExtension = null;
    }
  };
}
