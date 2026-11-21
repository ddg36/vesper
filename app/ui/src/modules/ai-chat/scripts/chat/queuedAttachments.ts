// Pi's queue protocol exposes text, not stable queue-item IDs. Track per-kind,
// per-occurrence images so identical messages do not overwrite each other.
export type QueueKind = 'steering' | 'followUp';
export type QueueTexts = Record<QueueKind, string[]>;
export type QueueWithImages<T> = QueueTexts & { images: Record<QueueKind, T[][]> };
type Entry<T> = { text: string; images: T[] };

export class QueuedAttachments<T> {
  private entries: Record<QueueKind, Entry<T>[]> = { steering: [], followUp: [] };
  private previous: QueueTexts | null = null;
  private paused = false;

  pause(): void { this.paused = true; }
  resume(): void { this.paused = false; }

  remember(kind: QueueKind, text: string, images: T[]): Entry<T> {
    const entry = { text, images };
    this.entries[kind].push(entry);
    return entry;
  }

  forget(kind: QueueKind, entry: Entry<T>): void {
    const items = this.entries[kind];
    const index = items.indexOf(entry);
    if (index !== -1) items.splice(index, 1);
  }

  // The queue consumes from the front. Match the longest retained prefix in
  // the new snapshot with a suffix of the previous one; remove consumed items.
  observe(queue?: QueueTexts): void {
    // clear_queue can broadcast an empty queue before its RPC result arrives.
    if (!queue || this.paused) return;
    if (this.previous) for (const kind of ['steering', 'followUp'] as const) {
      const old = this.previous[kind];
      const next = queue[kind] ?? [];
      let removed = old.length;
      for (let start = 0; start <= old.length; start++) {
        const suffix = old.slice(start);
        if (suffix.length <= next.length && suffix.every((text, i) => text === next[i])) {
          removed = start;
          break;
        }
      }
      for (const text of old.slice(0, removed)) {
        const index = this.entries[kind].findIndex(entry => entry.text === text);
        if (index !== -1) this.entries[kind].splice(index, 1);
      }
    }
    this.previous = { steering: [...(queue.steering ?? [])], followUp: [...(queue.followUp ?? [])] };
  }

  take(queue: QueueTexts): QueueWithImages<T> {
    const result: QueueWithImages<T> = {
      steering: [...queue.steering],
      followUp: [...queue.followUp],
      images: { steering: [], followUp: [] },
    };
    for (const kind of ['steering', 'followUp'] as const) {
      const available = [...this.entries[kind]];
      result.images[kind] = queue[kind].map(text => {
        const i = available.findIndex(entry => entry.text === text);
        return i === -1 ? [] : available.splice(i, 1)[0].images;
      });
    }
    this.clear();
    return result;
  }

  clear(): void {
    this.entries = { steering: [], followUp: [] };
    this.previous = null;
    this.paused = false;
  }
}
