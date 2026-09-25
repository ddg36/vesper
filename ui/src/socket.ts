// One reconnecting WebSocket per feature (/api/<tab>/ws), shared shape:
// sends before the socket opens are queued; `request()` resolves with the
// reply that echoes its `request_id` (rejects on `type:"error"` or
// `ok:false`); `{type:"open"}` is emitted on every (re)connect so modules can
// attach again.
import { ApiError } from './api';

type Listener = (message: any) => void;
const RECONNECT_MS = 1000;

export class ModuleSocket {
  private ws?: WebSocket;
  private nextId = 1;
  private queue: string[] = [];
  private pending = new Map<number, { resolve: (message: any) => void; reject: (error: ApiError) => void }>();
  private listeners = new Set<Listener>();

  constructor(private path: string) {}

  connect() {
    if (this.ws) return;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${this.path}`);
    this.ws = ws;
    ws.onopen = () => {
      for (const message of this.queue.splice(0)) ws.send(message);
      this.emit({ type: 'open' });
    };
    ws.onmessage = event => {
      const message = JSON.parse(event.data);
      const waiter = this.pending.get(message.request_id);
      if (waiter) {
        this.pending.delete(message.request_id);
        if (message.type === 'error' || message.ok === false) waiter.reject(new ApiError(message.error, message.detail));
        else waiter.resolve(message);
      }
      this.emit(message);
    };
    ws.onclose = () => {
      this.ws = undefined;
      for (const waiter of this.pending.values()) waiter.reject(new ApiError('ws.closed'));
      this.pending.clear();
      this.emit({ type: 'closed' });
      setTimeout(() => this.connect(), RECONNECT_MS);
    };
  }

  send(message: unknown) {
    const text = JSON.stringify(message);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(text);
    else this.queue.push(text);
  }

  request(message: Record<string, unknown>): Promise<any> {
    const requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(requestId, { resolve, reject });
      this.send({ ...message, request_id: requestId });
    });
  }

  on(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(message: any) {
    for (const listener of this.listeners) listener(message);
  }
}
