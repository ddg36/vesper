// Pi's internal model scope APIs differ across releases. Importing Pi's own
// resolver keeps Vesper's model favorites consistent with Pi's Ctrl+P cycle;
// normalize only its changing function name and result shape here.
type ScopedModel = { model: any; thinkingLevel?: string };
type ScopeResult = { scopedModels: ScopedModel[]; diagnostics: any[] };

export async function resolvePiModelScope(
  patterns: string[], models: any[], resolver: Record<string, any>,
): Promise<ScopeResult> {
  if (typeof resolver.resolveModelScopeFromModels === 'function') {
    const result = await resolver.resolveModelScopeFromModels(patterns, models);
    return Array.isArray(result)
      ? { scopedModels: result, diagnostics: [] }
      : { scopedModels: result.scopedModels ?? [], diagnostics: result.diagnostics ?? [] };
  }
  if (typeof resolver.resolveModelScope === 'function') {
    // Pi 0.74+ exposes resolveModelScope(patterns, registry), asynchronously,
    // and returns the scoped-model array directly (not an object).
    const result = await resolver.resolveModelScope(patterns, {
      getAvailable: async () => models,
    });
    return Array.isArray(result)
      ? { scopedModels: result, diagnostics: [] }
      : { scopedModels: result.scopedModels ?? [], diagnostics: result.diagnostics ?? [] };
  }
  throw new Error('model.scope_resolver_unavailable');
}

const reference = (model: any) => `${model.provider}/${model.id}`;

/** Set model-specific thinking via Pi's supported `model:level` scope syntax.
 * This is for Pi versions without SettingsManager.setModelThinkingLevel().
 * Expand a legacy glob scope before changing one model so we retain each
 * model's selection and thinking level; don't select an unchecked model by
 * accident. All mutations are validated by the caller before reaching here.
 */
export async function thinkingScopePatterns(
  patterns: string[] | undefined,
  models: any[],
  changes: { provider: string; modelId: string; level: string | null }[],
  resolver: Record<string, any>,
): Promise<string[]> {
  const scoped = patterns == null
    ? models.map(model => ({ model, thinkingLevel: undefined }))
    : (await resolvePiModelScope(patterns, models, resolver)).scopedModels;
  const entries = new Map<string, string | undefined>();
  for (const item of scoped) entries.set(reference(item.model), item.thinkingLevel);
  for (const change of changes) {
    const key = `${change.provider}/${change.modelId}`;
    if (!entries.has(key)) throw new Error('model.thinking_requires_selection');
    entries.set(key, change.level ?? undefined);
  }
  return [...entries].map(([key, level]) => level ? `${key}:${level}` : key);
}
