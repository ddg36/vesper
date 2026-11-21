// A Pi RPC is not the only way to read a conversation's history. The backend
// can read the saved JSONL without waking Pi; if the RPC times out, recover
// from the same chat's durable file rather than showing a false empty chat.
// Both readers MUST be scoped to the same chat id by the caller.
export interface HistorySnapshot {
  entries: any[];
  leafId: string | null;
}

/** An empty file before Pi binds the saved session is inconclusive. Do not
 *  show an old conversation as "empty" until attach has completed. */
export function historyConfirmed(snapshot: HistorySnapshot, attached: boolean): boolean {
  return attached || snapshot.entries.length > 0;
}

/** A recoverable attach failure has no request_id. A failed Pi command
 *  must NOT cause redundant session attach or restart activity. */
export function retryableAttachFailure(error: string, requestId?: unknown): boolean {
  return requestId == null && (error === 'internal' || error === 'pi.control_no_reply');
}

export async function historyWithFallback(
  fromPi: () => Promise<HistorySnapshot>,
  fromFile: () => Promise<HistorySnapshot>,
): Promise<{ snapshot: HistorySnapshot; source: 'pi' | 'file' }> {
  try {
    return { snapshot: await fromPi(), source: 'pi' };
  } catch (piError) {
    try {
      return { snapshot: await fromFile(), source: 'file' };
    } catch {
      // If both sources fail, surface the primary Pi failure. The caller
      // decides whether a previously displayed file snapshot is sufficient.
      throw piError;
    }
  }
}
