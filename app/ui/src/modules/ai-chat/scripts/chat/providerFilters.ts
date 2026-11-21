// Provider discovery is always grounded in Pi's registry. This file only
// classifies its metadata for browsing; it never creates provider records.
export type ProviderScope = 'local' | 'cloud' | 'subscription' | 'custom';
export type ProviderPrice = 'free' | 'paid' | 'unknown';
export type ProviderWeights = 'open' | 'closed' | 'unknown';
export type ProviderSize = 'small' | 'large' | 'unknown';

export type AuthProvider = {
  id: string; name: string; apiKey: boolean; oauth: boolean; stored: string | null;
};
export type CatalogModel = {
  provider: string; modelId: string; name: string; local?: boolean;
  inputCost?: number | null; outputCost?: number | null;
};
export type ProviderEntry = { provider: AuthProvider; models: CatalogModel[]; scopes: ProviderScope[] };

// These are *family hints*, not claims that an individual model's weights
// have a particular license. Models not identified by the registry stay unknown.
export function modelWeights(model: CatalogModel): ProviderWeights {
  const id = model.modelId.toLowerCase();
  if (/^(qwen|deepseek|llama[-\d]|meta-llama|gemma[-\d])/.test(id)) return 'open';
  if (/^(gpt-|o[134]-|claude-|gemini-)/.test(id)) return 'closed';
  return 'unknown';
}

export function modelSize(model: CatalogModel): ProviderSize {
  const match = model.modelId.toLowerCase().match(/(?:^|[-_:/])([\d]+(?:\.[\d]+)?)b(?:[-_:/.]|$)/);
  if (!match) return 'unknown';
  const billions = Number(match[1]);
  return billions <= 14 ? 'small' : billions >= 30 ? 'large' : 'unknown';
}

export function modelPrice(model: CatalogModel): ProviderPrice {
  // A self-hosted Colab API has no per-token bill, but GPU hours consume
  // Compute Units. Never show it as Free just because Pi's cost is zero.
  if (model.provider === 'colab-backup') return 'unknown';
  if (typeof model.inputCost !== 'number' || typeof model.outputCost !== 'number') return 'unknown';
  return model.inputCost === 0 && model.outputCost === 0 ? 'free' : 'paid';
}

export function catalogEntries(providers: AuthProvider[], models: CatalogModel[]): ProviderEntry[] {
  const byId = new Map<string, ProviderEntry>();
  for (const provider of providers) byId.set(provider.id, { provider, models: [], scopes: [] });
  for (const model of models) {
    if (!model.provider || !model.modelId) continue;
    if (!byId.has(model.provider)) {
      byId.set(model.provider, {
        provider: { id: model.provider, name: model.provider, apiKey: false, oauth: false, stored: null },
        models: [], scopes: [],
      });
    }
    byId.get(model.provider)!.models.push(model);
  }
  return [...byId.values()].map(entry => {
    const hasLocal = entry.models.some(m => m.local);
    const hasRemote = entry.models.some(m => !m.local);
    // An unrecognized Pi registry provider can be configured by the user,
    // but we do not assume that every unrecognized provider is custom.
    const local = hasLocal || /^(ollama|llama\.cpp|lm-studio|lmstudio)$/i.test(entry.provider.id);
    const scopes: ProviderScope[] = [];
    if (local) scopes.push('local');
    if ((entry.provider.apiKey || (hasRemote && !entry.provider.oauth)) && (!local || hasRemote)) scopes.push('cloud');
    if (entry.provider.oauth) scopes.push('subscription');
    // Custom is a configuration workflow, never an inferred provider type.
    return { ...entry, scopes };
  }).sort((a, b) => a.provider.name.localeCompare(b.provider.name));
}

export type ProviderFilter = {
  search: string; letter: string; family: string;
  price: ProviderPrice | 'all'; weights: ProviderWeights | 'all'; size: ProviderSize | 'all';
};

export function filteredEntries(entries: ProviderEntry[], scope: ProviderScope, filter: ProviderFilter): ProviderEntry[] {
  const search = filter.search.trim().toLocaleLowerCase();
  return entries.filter(entry => {
    if (!entry.scopes.includes(scope)) return false;
    const { provider, models } = entry;
    if (filter.letter !== 'all' && provider.name[0]?.toUpperCase() !== filter.letter) return false;
    if (search && ![provider.name, provider.id, ...models.flatMap(m => [m.name, m.modelId])]
      .some(s => s.toLocaleLowerCase().includes(search))) return false;
    if (filter.family !== 'all' && ![provider.name, provider.id, ...models.flatMap(m => [m.name, m.modelId])]
      .some(s => s.toLowerCase().includes(filter.family.toLowerCase()))) return false;
    // A family or search match on one model must not borrow the size/price
    // of another model in the same provider.
    if (filter.price !== 'all' || filter.weights !== 'all' || filter.size !== 'all') {
      const matches = (value: string, query: string) => value.toLowerCase().includes(query.toLowerCase());
      const providerFamily = filter.family === 'all' || matches(provider.name, filter.family) || matches(provider.id, filter.family);
      const providerSearch = !search || matches(provider.name, search) || matches(provider.id, search);
      return models.some(model =>
        (scope !== 'local' || model.local) &&
        (scope !== 'cloud' || !model.local) &&
        (providerFamily || matches(model.name, filter.family) || matches(model.modelId, filter.family)) &&
        (providerSearch || matches(model.name, search) || matches(model.modelId, search)) &&
        (filter.price === 'all' || modelPrice(model) === filter.price) &&
        (filter.weights === 'all' || modelWeights(model) === filter.weights) &&
        (filter.size === 'all' || modelSize(model) === filter.size));
    }
    return true;
  });
}
