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
  private pending = new Map<number, { resolve: (message: any) => void; reject: (error: ApiError) => void; timer?: ReturnType<typeof setTimeout> }>();
  private listeners = new Set<Listener>();

  constructor(private path: string) {}

  connect() {
    if (this.ws) return;
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${this.path}`);
    this.ws = ws;
    ws.onopen = () => {
      const queued = this.queue.splice(0);
      // Active listeners reattach; stale attach/detach messages from components
      // unmounted while connecting must not be replayed.
      this.emit({ type: 'open' });
      for (const message of queued) {
        const type = JSON.parse(message)?.type;
        if (type !== 'attach' && type !== 'detach') ws.send(message);
      }
    };
    ws.onmessage = event => {
      const message = JSON.parse(event.data);
      const waiter = this.pending.get(message.request_id);
      if (waiter) {
        this.pending.delete(message.request_id);
        if (waiter.timer) clearTimeout(waiter.timer);
        if (message.type === 'error' || message.ok === false) waiter.reject(new ApiError(message.error, message.detail));
        else waiter.resolve(message);
      }
      this.emit(message);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = undefined;
      // A rejected command must never be replayed after reconnecting.
      // Also discard stale attach/detach messages: active listeners reattach.
      this.queue = [];
      for (const waiter of this.pending.values()) {
        if (waiter.timer) clearTimeout(waiter.timer);
        waiter.reject(new ApiError('ws.closed'));
      }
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

  request(message: Record<string, unknown>, timeoutMs?: number): Promise<any> {
    const requestId = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = timeoutMs ? setTimeout(() => {
        this.pending.delete(requestId);
        // A timed-out command queued while disconnected must never run later.
        this.queue = this.queue.filter(raw => {
          try { return JSON.parse(raw)?.request_id !== requestId; } catch { return true; }
        });
        reject(new ApiError('ws.timeout'));
      }, timeoutMs) : undefined;
      this.pending.set(requestId, { resolve, reject, timer });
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
