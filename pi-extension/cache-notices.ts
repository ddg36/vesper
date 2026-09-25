// Pi's own cache-stats calculation turned into serializable notices. The
// algorithm stays in Pi; vesper keeps the entryId so each notice sits next
// to the right message when a session is reopened.
type CacheMiss = {
  missedTokens: number;
  missedCost: number;
  idleMs: number;
  modelChanged: boolean;
};

// Same thresholds as Pi's InteractiveMode.addCacheMissNotice.
const MIN_MISSED_TOKENS = 20_000;
const MIN_MISSED_COST = 0.1;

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
      if (miss && (miss.missedTokens >= MIN_MISSED_TOKENS || miss.missedCost >= MIN_MISSED_COST)) {
        notices.push({ entryId: entry.id, kind: 'cache-miss', ...miss });
      }
    } else if ((entry?.type === 'compaction' || entry?.type === 'branch_summary') && entry.usage) {
      const usage = entry.usage;
      notices.push({
        entryId: entry.id,
        kind: entry.type === 'compaction' ? 'compaction-cost' : 'branch-cost',
        tokens: Number(usage.input || 0) + Number(usage.output || 0) + Number(usage.cacheRead || 0) + Number(usage.cacheWrite || 0),
        cost: Number(usage.cost?.total || 0),
      });
    }
  }
  return { notices, lastAssistantEntryId };
}
