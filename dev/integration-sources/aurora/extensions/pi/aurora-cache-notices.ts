type CacheMiss = {
  missedTokens: number;
  missedCost: number;
  idleMs: number;
  modelChanged: boolean;
};

// Adapta el cálculo oficial de cache-stats de Pi a datos serializables. El
// algoritmo sigue viviendo en Pi; Aurora sólo conserva el entryId para poder
// colocar cada aviso junto al mensaje correcto al reabrir una sesión.
export function nativeCacheNotices(
  entries: readonly any[],
  models: any,
  collectCacheMisses: (entries: readonly any[], models: any) => Map<any, CacheMiss>,
) {
  const misses = collectCacheMisses(entries, models);
  const notices: any[] = [];
  let lastAssistantEntryId: string | null = null;
  for (const entry of entries) {
    if (entry?.type === 'message' && entry.message?.role === 'assistant') {
      lastAssistantEntryId = entry.id || null;
      const miss = misses.get(entry.message);
      // Igual que InteractiveMode.addCacheMissNotice de Pi.
      if (miss && (miss.missedTokens >= 20_000 || miss.missedCost >= 0.1)) {
        notices.push({ entryId: entry.id, kind: 'cache-miss', ...miss });
      }
    } else if ((entry?.type === 'compaction' || entry?.type === 'branch_summary') && entry.usage) {
      const usage = entry.usage;
      notices.push({
        entryId: entry.id,
        kind: entry.type === 'compaction' ? 'compaction-cost' : 'branch-cost',
        tokens: Number(usage.input || 0) + Number(usage.output || 0)
          + Number(usage.cacheRead || 0) + Number(usage.cacheWrite || 0),
        cost: Number(usage.cost?.total || 0),
      });
    }
  }
  return { notices, lastAssistantEntryId };
}
