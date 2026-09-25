// The user's live events (/api/events, SSE), one connection for every
// module: a browser allows only 6 HTTP/1.1 connections per host, and each
// open EventSource holds one. Events only wake modules; they reload the
// truth from the API. `{type: "open"}` is emitted on every (re)connect.
type Listener = (event: { type: string; [key: string]: any }) => void;

const listeners = new Set<Listener>();
let source: EventSource | null = null;

export function onEvent(listener: Listener): () => void {
  listeners.add(listener);
  if (!source) {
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
    }
  };
}
