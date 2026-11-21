// The latest measured context is not a live estimate while Pi is working.
// Missing token usage or a model window must stay unknown, never become 0%.
export interface ContextSnapshot {
  used: number | null;
  capacity: number | null;
  remaining: number | null;
  percent: number | null;
}

export function contextSnapshot(context: number, modelWindow: unknown): ContextSnapshot {
  const used = Number.isFinite(context) && context > 0 ? Math.floor(context) : null;
  const capacity = typeof modelWindow === 'number' && Number.isFinite(modelWindow) && modelWindow > 0
    ? Math.floor(modelWindow) : null;
  const remaining = used !== null && capacity !== null ? Math.max(0, capacity - used) : null;
  const percent = used !== null && capacity !== null ? Math.round((used / capacity) * 100) : null;
  return { used, capacity, remaining, percent };
}
